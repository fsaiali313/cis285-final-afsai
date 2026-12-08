import {
  ActivityType,
  Expense,
  Prisma,
  RecurrenceRule,
  RecurringExpenseLink,
} from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { nextRecurringDate, usesAnchorDay } from '@/lib/recurrence'
import { ExpenseFormValues, GroupFormValues } from '@/lib/schemas'
import { TRPCError } from '@trpc/server'

// Re-exported for backwards compatibility with existing server-side importers.
export { randomId }

async function lockGroup(
  transaction: Prisma.TransactionClient,
  groupId: string,
) {
  const [group] = await transaction.$queryRaw<{ closedAt: Date | null }[]>`
    SELECT "closedAt" FROM "Group" WHERE "id" = ${groupId} FOR UPDATE
  `
  return group
}

function requireOpenGroup(group: { closedAt: Date | null } | undefined) {
  if (!group)
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' })
  if (group.closedAt) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message:
        'This group is closed. Reopen it before changing expenses or removing participants.',
    })
  }
}

export async function setGroupClosed(groupId: string, closed: boolean) {
  return prisma.$transaction(async (transaction) => {
    const group = await lockGroup(transaction, groupId)
    if (!group)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' })

    const closedAt = closed ? (group.closedAt ?? new Date()) : null
    if (closedAt !== group.closedAt) {
      await transaction.group.update({
        where: { id: groupId },
        data: { closedAt },
      })
    }
    return { groupId, closedAt }
  })
}

export async function createGroup(groupFormValues: GroupFormValues) {
  return prisma.group.create({
    data: {
      id: randomId(),
      name: groupFormValues.name,
      information: groupFormValues.information,
      currency: groupFormValues.currency,
      currencyCode: groupFormValues.currencyCode,
      participants: {
        createMany: {
          data: groupFormValues.participants.map(({ name }) => ({
            id: randomId(),
            name,
          })),
        },
      },
    },
    include: { participants: true },
  })
}

export async function createExpense(
  expenseFormValues: ExpenseFormValues,
  groupId: string,
  participantId?: string,
  // The expense form mints the id up front so the split it previews is the
  // one the saved expense gets (the id seeds who takes the leftover minor
  // unit, see `getExpenseShares`).
  expenseId: string = randomId(),
): Promise<Expense> {
  return prisma.$transaction(async (transaction) => {
    requireOpenGroup(await lockGroup(transaction, groupId))
    const group = await getGroup(groupId, transaction)
    if (!group) throw new Error(`Invalid group ID: ${groupId}`)

    for (const participant of [
      expenseFormValues.paidBy,
      ...expenseFormValues.paidFor.map((p) => p.participant),
    ]) {
      if (!group.participants.some((p) => p.id === participant))
        throw new Error(`Invalid participant ID: ${participant}`)
    }

    await logActivity(
      groupId,
      ActivityType.CREATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expenseFormValues.title,
      },
      transaction,
    )

    const isCreateRecurrence =
      expenseFormValues.recurrenceRule !== RecurrenceRule.NONE
    const recurringExpenseLinkPayload = createPayloadForNewRecurringExpenseLink(
      expenseFormValues.recurrenceRule as RecurrenceRule,
      expenseFormValues.expenseDate,
      groupId,
    )

    return transaction.expense.create({
      data: {
        id: expenseId,
        groupId,
        expenseDate: expenseFormValues.expenseDate,
        categoryId: expenseFormValues.category,
        amount: expenseFormValues.amount,
        originalAmount: expenseFormValues.originalAmount,
        originalCurrency: expenseFormValues.originalCurrency,
        conversionRate: expenseFormValues.conversionRate,
        title: expenseFormValues.title,
        paidById: expenseFormValues.paidBy,
        splitMode: expenseFormValues.splitMode,
        recurrenceRule: expenseFormValues.recurrenceRule,
        recurringExpenseLink: {
          ...(isCreateRecurrence
            ? {
                create: recurringExpenseLinkPayload,
              }
            : {}),
        },
        paidFor: {
          createMany: {
            data: expenseFormValues.paidFor.map((paidFor) => ({
              participantId: paidFor.participant,
              shares: paidFor.shares,
            })),
          },
        },
        isReimbursement: expenseFormValues.isReimbursement,
        documents: {
          createMany: {
            data: expenseFormValues.documents.map((doc) => ({
              id: randomId(),
              url: doc.url,
              width: doc.width,
              height: doc.height,
            })),
          },
        },
        notes: expenseFormValues.notes,
      },
    })
  })
}

export async function deleteExpense(
  groupId: string,
  expenseId: string,
  participantId?: string,
) {
  return prisma.$transaction(async (transaction) => {
    requireOpenGroup(await lockGroup(transaction, groupId))
    const existingExpense = await getExpense(groupId, expenseId, transaction)
    if (!existingExpense)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found' })
    await logActivity(
      groupId,
      ActivityType.DELETE_EXPENSE,
      {
        participantId,
        expenseId,
        data: existingExpense.title,
      },
      transaction,
    )

    await transaction.expense.delete({
      where: { id: expenseId, groupId },
      include: { paidFor: true, paidBy: true },
    })
  })
}

// Instead of deleting a group and all its data right away, it is scheduled for
// deletion, and can be restored during this grace period. Once it is over, the
// group is purged by src/lib/group-deletion.ts.
const GROUP_DELETION_GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000

export async function scheduleGroupDeletion(
  groupId: string,
  groupName: string,
  participantId?: string,
) {
  // A single conditional update, so that two concurrent requests cannot both
  // succeed, nor push the deletion date back.
  const { count } = await prisma.group.updateMany({
    where: { id: groupId, name: groupName, deleteAt: null },
    data: { deleteAt: new Date(Date.now() + GROUP_DELETION_GRACE_PERIOD_MS) },
  })
  if (count === 0) {
    const group = await getGroup(groupId)
    if (!group) throw new Error('Invalid group ID')
    if (group.deleteAt)
      throw new Error('Group is already scheduled for deletion')
    throw new Error('Group name does not match')
  }

  await logActivity(groupId, ActivityType.SCHEDULE_GROUP_DELETION, {
    participantId,
  })
}

export async function restoreGroup(groupId: string, participantId?: string) {
  // Once its deletion date has passed, the group may be being purged: it can
  // no longer be restored.
  const { count } = await prisma.group.updateMany({
    where: { id: groupId, deleteAt: { gt: new Date() } },
    data: { deleteAt: null },
  })
  if (count === 0)
    throw new Error(
      'Group is not scheduled for deletion, or can no longer be restored',
    )

  await logActivity(groupId, ActivityType.RESTORE_GROUP, { participantId })
}

export async function getGroupExpensesParticipants(groupId: string) {
  const [payers, paidFor] = await Promise.all([
    prisma.expense.findMany({
      where: { groupId },
      distinct: ['paidById'],
      select: { paidById: true },
    }),
    prisma.expensePaidFor.findMany({
      where: { expense: { groupId } },
      distinct: ['participantId'],
      select: { participantId: true },
    }),
  ])

  return Array.from(
    new Set([
      ...payers.map((expense) => expense.paidById),
      ...paidFor.map((row) => row.participantId),
    ]),
  )
}

export async function getGroups(groupIds: string[]) {
  return (
    await prisma.group.findMany({
      where: { id: { in: groupIds } },
      include: { _count: { select: { participants: true } } },
    })
  ).map((group) => ({
    ...group,
    createdAt: group.createdAt.toISOString(),
  }))
}

export async function updateExpense(
  groupId: string,
  expenseId: string,
  expenseFormValues: ExpenseFormValues,
  participantId?: string,
) {
  return prisma.$transaction(async (transaction) => {
    requireOpenGroup(await lockGroup(transaction, groupId))
    const group = await getGroup(groupId, transaction)
    if (!group) throw new Error(`Invalid group ID: ${groupId}`)

    const existingExpense = await getExpense(groupId, expenseId, transaction)
    if (!existingExpense)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found' })

    for (const participant of [
      expenseFormValues.paidBy,
      ...expenseFormValues.paidFor.map((p) => p.participant),
    ]) {
      if (!group.participants.some((p) => p.id === participant))
        throw new Error(`Invalid participant ID: ${participant}`)
    }

    const newDocuments = expenseFormValues.documents.filter(
      (doc) =>
        !existingExpense.documents.some((existing) => existing.id === doc.id),
    )
    // A document ID is globally unique. Nested create also protects against a
    // concurrent claim from an expense in a different group.
    if (
      newDocuments.length > 0 &&
      (await transaction.expenseDocument.findFirst({
        where: { id: { in: newDocuments.map((doc) => doc.id) } },
        select: { id: true },
      }))
    ) {
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'An attachment ID is already in use.',
      })
    }

    await logActivity(
      groupId,
      ActivityType.UPDATE_EXPENSE,
      {
        participantId,
        expenseId,
        data: expenseFormValues.title,
      },
      transaction,
    )

    const isDeleteRecurrenceExpenseLink =
      existingExpense.recurrenceRule !== RecurrenceRule.NONE &&
      expenseFormValues.recurrenceRule === RecurrenceRule.NONE &&
      // Delete the existing RecurrenceExpenseLink only if it has not been acted upon yet
      existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null

    const expenseDateChanged =
      existingExpense.expenseDate.getUTCFullYear() !==
        expenseFormValues.expenseDate.getUTCFullYear() ||
      existingExpense.expenseDate.getUTCMonth() !==
        expenseFormValues.expenseDate.getUTCMonth() ||
      existingExpense.expenseDate.getUTCDate() !==
        expenseFormValues.expenseDate.getUTCDate()
    const isUpdateRecurrenceExpenseLink =
      existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null &&
      expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
      (existingExpense.recurrenceRule !== expenseFormValues.recurrenceRule ||
        expenseDateChanged)
    const isCreateRecurrenceExpenseLink =
      existingExpense.recurrenceRule === RecurrenceRule.NONE &&
      expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
      // Create a new RecurrenceExpenseLink only if one does not already exist for the expense
      existingExpense.recurringExpenseLink === null

    const newRecurringExpenseLink = createPayloadForNewRecurringExpenseLink(
      expenseFormValues.recurrenceRule as RecurrenceRule,
      expenseFormValues.expenseDate,
      groupId,
    )

    const updatedAnchorDay = usesAnchorDay(expenseFormValues.recurrenceRule)
      ? expenseFormValues.expenseDate.getUTCDate()
      : null
    const updatedRecurrenceExpenseLinkNextExpenseDate = nextRecurringDate(
      expenseFormValues.recurrenceRule,
      expenseFormValues.expenseDate,
      updatedAnchorDay,
    )

    return transaction.expense.update({
      where: { id: expenseId, groupId },
      data: {
        expenseDate: expenseFormValues.expenseDate,
        amount: expenseFormValues.amount,
        originalAmount: expenseFormValues.originalAmount,
        originalCurrency: expenseFormValues.originalCurrency,
        conversionRate: expenseFormValues.conversionRate,
        title: expenseFormValues.title,
        categoryId: expenseFormValues.category,
        paidById: expenseFormValues.paidBy,
        splitMode: expenseFormValues.splitMode,
        recurrenceRule: expenseFormValues.recurrenceRule,
        paidFor: {
          create: expenseFormValues.paidFor
            .filter(
              (p) =>
                !existingExpense.paidFor.some(
                  (pp) => pp.participantId === p.participant,
                ),
            )
            .map((paidFor) => ({
              participantId: paidFor.participant,
              shares: paidFor.shares,
            })),
          update: expenseFormValues.paidFor
            .filter((p) =>
              existingExpense.paidFor.some(
                (pp) => pp.participantId === p.participant,
              ),
            )
            .map((paidFor) => ({
              where: {
                expenseId_participantId: {
                  expenseId,
                  participantId: paidFor.participant,
                },
              },
              data: {
                shares: paidFor.shares,
              },
            })),
          deleteMany: existingExpense.paidFor.filter(
            (paidFor) =>
              !expenseFormValues.paidFor.some(
                (pf) => pf.participant === paidFor.participantId,
              ),
          ),
        },
        recurringExpenseLink: {
          ...(isCreateRecurrenceExpenseLink
            ? {
                create: newRecurringExpenseLink,
              }
            : {}),
          ...(isUpdateRecurrenceExpenseLink
            ? {
                update: {
                  nextExpenseDate: updatedRecurrenceExpenseLinkNextExpenseDate,
                  anchorDay: updatedAnchorDay,
                },
              }
            : {}),
          delete: isDeleteRecurrenceExpenseLink,
        },
        isReimbursement: expenseFormValues.isReimbursement,
        documents: {
          createMany: { data: newDocuments },
          deleteMany: existingExpense.documents
            .filter(
              (existingDoc) =>
                !expenseFormValues.documents.some(
                  (doc) => doc.id === existingDoc.id,
                ),
            )
            .map((doc) => ({
              id: doc.id,
            })),
        },
        notes: expenseFormValues.notes,
      },
    })
  })
}

export async function updateGroup(
  groupId: string,
  groupFormValues: GroupFormValues,
  participantId?: string,
) {
  return prisma.$transaction(async (transaction) => {
    const lockedGroup = await lockGroup(transaction, groupId)
    const existingGroup = await getGroup(groupId, transaction)
    if (!existingGroup)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' })

    const removedParticipants = existingGroup.participants.filter(
      (participant) =>
        !groupFormValues.participants.some(({ id }) => id === participant.id),
    )
    if (removedParticipants.length > 0) requireOpenGroup(lockedGroup)

    await logActivity(
      groupId,
      ActivityType.UPDATE_GROUP,
      { participantId },
      transaction,
    )

    return transaction.group.update({
      where: { id: groupId },
      data: {
        name: groupFormValues.name,
        information: groupFormValues.information,
        currency: groupFormValues.currency,
        currencyCode: groupFormValues.currencyCode,
        participants: {
          deleteMany: removedParticipants.map(({ id }) => ({ id })),
          updateMany: groupFormValues.participants
            .filter((participant) => participant.id !== undefined)
            .map((participant) => ({
              where: { id: participant.id },
              data: {
                name: participant.name,
              },
            })),
          createMany: {
            data: groupFormValues.participants
              .filter((participant) => participant.id === undefined)
              .map((participant) => ({
                id: randomId(),
                name: participant.name,
              })),
          },
        },
      },
    })
  })
}

export async function getGroup(
  groupId: string,
  transaction: Prisma.TransactionClient = prisma,
) {
  return transaction.group.findUnique({
    where: { id: groupId },
    include: { participants: true },
  })
}

export async function getCategories() {
  return prisma.category.findMany()
}

export async function getGroupExpenses(
  groupId: string,
  options?: { offset?: number; length?: number; filter?: string },
) {
  await createRecurringExpenses()

  return prisma.expense.findMany({
    select: {
      amount: true,
      category: true,
      createdAt: true,
      expenseDate: true,
      id: true,
      isReimbursement: true,
      originalAmount: true,
      originalCurrency: true,
      paidBy: { select: { id: true, name: true } },
      paidFor: {
        select: {
          participant: { select: { id: true, name: true } },
          shares: true,
        },
      },
      splitMode: true,
      recurrenceRule: true,
      title: true,
      _count: { select: { documents: true } },
    },
    where: {
      groupId,
      // Search matches the title or the notes (#601).
      OR: options?.filter
        ? [
            { title: { contains: options.filter, mode: 'insensitive' } },
            { notes: { contains: options.filter, mode: 'insensitive' } },
          ]
        : undefined,
    },
    orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
    skip: options && options.offset,
    take: options && options.length,
  })
}

export async function getGroupExpenseCount(groupId: string) {
  return prisma.expense.count({ where: { groupId } })
}

/**
 * Returns the currently active recurring expenses of a group: the latest frame
 * of every ongoing recurring series. Each materialized frame keeps its own
 * `recurringExpenseLink`, but only the current frame's link is still "open"
 * (`nextExpenseCreatedAt` is null) — past frames have it set once their
 * successor is created (see `createRecurringExpenses`). Filtering on the open
 * link ensures a single subscription is counted only once. Used for recurring
 * stats (#508).
 */
export async function getActiveRecurringExpenses(groupId: string) {
  await createRecurringExpenses()

  return prisma.expense.findMany({
    select: {
      id: true,
      title: true,
      amount: true,
      category: true,
      recurrenceRule: true,
      isReimbursement: true,
    },
    where: {
      groupId,
      isReimbursement: false,
      recurrenceRule: { not: RecurrenceRule.NONE },
      recurringExpenseLink: { is: { nextExpenseCreatedAt: null } },
    },
    orderBy: { amount: 'desc' },
  })
}

export async function getExpense(
  groupId: string,
  expenseId: string,
  transaction: Prisma.TransactionClient = prisma,
) {
  return transaction.expense.findUnique({
    where: { id: expenseId, groupId },
    include: {
      paidBy: true,
      paidFor: true,
      category: true,
      documents: true,
      recurringExpenseLink: true,
    },
  })
}

export async function getActivities(
  groupId: string,
  options?: { offset?: number; length?: number },
) {
  const activities = await prisma.activity.findMany({
    where: { groupId },
    orderBy: [{ time: 'desc' }],
    skip: options?.offset,
    take: options?.length,
  })

  const expenseIds = activities
    .map((activity) => activity.expenseId)
    .filter(Boolean)
  const expenses = await prisma.expense.findMany({
    where: {
      groupId,
      id: { in: expenseIds },
    },
  })

  return activities.map((activity) => ({
    ...activity,
    expense:
      activity.expenseId !== null
        ? expenses.find((expense) => expense.id === activity.expenseId)
        : undefined,
  }))
}

export async function logActivity(
  groupId: string,
  activityType: ActivityType,
  extra?: { participantId?: string; expenseId?: string; data?: string },
  transaction: Prisma.TransactionClient = prisma,
) {
  return transaction.activity.create({
    data: {
      id: randomId(),
      groupId,
      activityType,
      ...extra,
    },
  })
}

async function createRecurringExpenses() {
  const localDate = new Date() // Current local date
  const utcDateFromLocal = new Date(
    Date.UTC(
      localDate.getUTCFullYear(),
      localDate.getUTCMonth(),
      localDate.getUTCDate(),
      // More precision beyond date is required to ensure that recurring Expenses are created within <most precises unit> of when expected
      localDate.getUTCHours(),
      localDate.getUTCMinutes(),
    ),
  )

  const dueLinks = await prisma.recurringExpenseLink.findMany({
    where: {
      nextExpenseCreatedAt: null,
      nextExpenseDate: { lte: utcDateFromLocal },
      currentFrameExpense: { group: { closedAt: null } },
    },
    select: {
      id: true,
      currentFrameExpense: { select: { groupId: true } },
    },
  })

  for (const link of dueLinks) {
    const { groupId } = link.currentFrameExpense
    let linkId: string | null = link.id
    while (linkId !== null) {
      const currentLinkId: string = linkId
      linkId = await prisma
        .$transaction(async (transaction) => {
          const group = await lockGroup(transaction, groupId)
          if (!group || group.closedAt) return null

          // An edit or another reader may have changed the frame since selection.
          const currentLink = await transaction.recurringExpenseLink.findUnique(
            {
              where: {
                id: currentLinkId,
                nextExpenseCreatedAt: null,
                nextExpenseDate: { lt: utcDateFromLocal },
                currentFrameExpense: { groupId },
              },
              include: {
                currentFrameExpense: {
                  include: { paidFor: true, documents: true },
                },
              },
            },
          )
          if (!currentLink) return null

          const { paidFor, documents, ...frame } =
            currentLink.currentFrameExpense
          const recurrenceRule = frame.recurrenceRule
          if (!recurrenceRule || recurrenceRule === RecurrenceRule.NONE)
            return null

          const anchorDay =
            currentLink.anchorDay ??
            (usesAnchorDay(recurrenceRule)
              ? frame.expenseDate.getUTCDate()
              : null)
          const nextLinkId = randomId()
          const expense = await transaction.expense.create({
            data: {
              ...frame,
              id: randomId(),
              expenseDate: currentLink.nextExpenseDate,
              paidFor: {
                createMany: {
                  data: paidFor.map(({ participantId, shares }) => ({
                    participantId,
                    shares,
                  })),
                },
              },
              documents: {
                createMany: {
                  data: documents.map(({ url, width, height }) => ({
                    id: randomId(),
                    url,
                    width,
                    height,
                  })),
                },
              },
              recurringExpenseLink: {
                create: {
                  groupId,
                  id: nextLinkId,
                  nextExpenseDate: nextRecurringDate(
                    recurrenceRule,
                    currentLink.nextExpenseDate,
                    anchorDay,
                  ),
                  anchorDay,
                },
              },
            },
          })
          await transaction.recurringExpenseLink.update({
            where: { id: currentLinkId, nextExpenseCreatedAt: null },
            data: { nextExpenseCreatedAt: expense.createdAt, anchorDay },
          })
          return nextLinkId
        })
        .catch((error) => {
          console.error(
            'Failed to generate recurring expense for link %s',
            currentLinkId,
            error,
          )
          return null
        })
    }
  }
}

function createPayloadForNewRecurringExpenseLink(
  recurrenceRule: RecurrenceRule,
  priorDateToNextRecurrence: Date,
  groupId: String,
): RecurringExpenseLink {
  const anchorDay = usesAnchorDay(recurrenceRule)
    ? priorDateToNextRecurrence.getUTCDate()
    : null
  const nextExpenseDate = nextRecurringDate(
    recurrenceRule,
    priorDateToNextRecurrence,
    anchorDay,
  )

  const recurringExpenseLinkId = randomId()
  const recurringExpenseLinkPayload = {
    id: recurringExpenseLinkId,
    groupId: groupId,
    nextExpenseDate: nextExpenseDate,
    anchorDay,
  }

  return recurringExpenseLinkPayload as RecurringExpenseLink
}
