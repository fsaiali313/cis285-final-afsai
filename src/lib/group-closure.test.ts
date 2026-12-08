import {
  createExpense,
  deleteExpense,
  getGroupExpenses,
  setGroupClosed,
  updateExpense,
  updateGroup,
} from './api'
import { prisma } from './prisma'
import { expenseFormSchema } from './schemas'

jest.mock('./prisma', () => ({
  prisma: {
    $transaction: jest.fn(),
    recurringExpenseLink: { findMany: jest.fn() },
    expense: { findMany: jest.fn() },
  },
}))

jest.mock('./random', () => ({ randomId: () => 'generated-id' }))

const groupId = 'group-1'
const closedAt = new Date('2026-01-01T00:00:00Z')
const values = expenseFormSchema.parse({
  title: 'Train tickets',
  expenseDate: new Date('2026-01-01T00:00:00Z'),
  amount: 2500,
  category: 29,
  paidBy: 'participant-1',
  paidFor: [{ participant: 'participant-1', shares: 1 }],
  splitMode: 'EVENLY',
  saveDefaultSplittingOptions: false,
  recurrenceRule: 'NONE',
  isReimbursement: false,
  documents: [],
})

const transaction = {
  $queryRaw: jest.fn(),
  group: { findUnique: jest.fn(), update: jest.fn() },
  expense: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  expenseDocument: { findFirst: jest.fn() },
  recurringExpenseLink: { findUnique: jest.fn(), update: jest.fn() },
  activity: { create: jest.fn() },
}

beforeEach(() => {
  jest.resetAllMocks()
  jest
    .mocked(prisma.$transaction)
    .mockImplementation((async (callback: (tx: unknown) => unknown) =>
      callback(transaction)) as never)
  transaction.$queryRaw.mockResolvedValue([{ closedAt }])
  transaction.group.findUnique.mockResolvedValue({
    id: groupId,
    participants: [{ id: 'participant-1', name: 'Ali' }],
  })
})

it('closes an open group and keeps the same timestamp on a repeated close', async () => {
  transaction.$queryRaw.mockResolvedValueOnce([{ closedAt: null }])
  const result = await setGroupClosed(groupId, true)
  expect(result).toEqual({ groupId, closedAt: expect.any(Date) })
  expect(transaction.group.update).toHaveBeenCalledWith({
    where: { id: groupId },
    data: { closedAt: result.closedAt },
  })
  transaction.$queryRaw.mockResolvedValue([{ closedAt: result.closedAt }])
  await expect(setGroupClosed(groupId, true)).resolves.toEqual(result)
  expect(transaction.group.update).toHaveBeenCalledTimes(1)
})

it('reopens a closed group and does not write when it is already open', async () => {
  await expect(setGroupClosed(groupId, false)).resolves.toEqual({
    groupId,
    closedAt: null,
  })
  expect(transaction.group.update).toHaveBeenCalledWith({
    where: { id: groupId },
    data: { closedAt: null },
  })
  transaction.$queryRaw.mockResolvedValue([{ closedAt: null }])
  await expect(setGroupClosed(groupId, false)).resolves.toEqual({
    groupId,
    closedAt: null,
  })
  expect(transaction.group.update).toHaveBeenCalledTimes(1)
})

it.each([true, false])(
  'returns NOT_FOUND for a missing group (close=%p)',
  async (close) => {
    transaction.$queryRaw.mockResolvedValue([])
    await expect(setGroupClosed(groupId, close)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    expect(transaction.group.update).not.toHaveBeenCalled()
  },
)

it.each([
  ['create', () => createExpense(values, groupId)],
  ['update', () => updateExpense(groupId, 'expense-1', values)],
  ['delete', () => deleteExpense(groupId, 'expense-1')],
] as const)(
  'rejects a closed-group %s before expense or activity writes',
  async (_action, mutate) => {
    await expect(mutate()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    })
    expect(transaction.$queryRaw).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.stringContaining('SELECT "closedAt" FROM "Group"'),
      ]),
      groupId,
    )
    expect(transaction.expense.findUnique).not.toHaveBeenCalled()
    expect(transaction.activity.create).not.toHaveBeenCalled()
    expect(transaction.expense.create).not.toHaveBeenCalled()
    expect(transaction.expense.update).not.toHaveBeenCalled()
    expect(transaction.expense.delete).not.toHaveBeenCalled()
  },
)

it.each([
  ['update', () => updateExpense(groupId, 'foreign-expense', values)],
  ['delete', () => deleteExpense(groupId, 'foreign-expense')],
] as const)(
  'scopes an open-group %s to expenses in the locked group',
  async (_action, mutate) => {
    transaction.$queryRaw.mockResolvedValue([{ closedAt: null }])
    transaction.expense.findUnique.mockResolvedValue(null)
    await expect(mutate()).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(transaction.expense.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'foreign-expense', groupId } }),
    )
    expect(transaction.activity.create).not.toHaveBeenCalled()
    expect(transaction.expense.update).not.toHaveBeenCalled()
    expect(transaction.expense.delete).not.toHaveBeenCalled()
  },
)

it('rejects an attachment ID already in use without reassigning it', async () => {
  transaction.$queryRaw.mockResolvedValue([{ closedAt: null }])
  transaction.expense.findUnique.mockResolvedValue({ documents: [] })
  transaction.expenseDocument.findFirst.mockResolvedValue({ id: 'foreign-doc' })
  await expect(
    updateExpense(groupId, 'expense-1', {
      ...values,
      documents: [
        {
          id: 'foreign-doc',
          url: 'https://example.com/receipt.jpg',
          width: 200,
          height: 100,
        },
      ],
    }),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(transaction.expense.update).not.toHaveBeenCalled()
  expect(transaction.activity.create).not.toHaveBeenCalled()
})

it('blocks participant removal while allowing a rename in a closed group', async () => {
  const input = {
    name: 'Weekend trip',
    currency: '$',
    participants: [{ name: 'Maya' }],
  }
  await expect(updateGroup(groupId, input)).rejects.toMatchObject({
    code: 'PRECONDITION_FAILED',
  })
  expect(transaction.group.update).not.toHaveBeenCalled()
  expect(transaction.activity.create).not.toHaveBeenCalled()
  await updateGroup(groupId, {
    ...input,
    participants: [{ id: 'participant-1', name: 'Ali F.' }],
  })
  expect(transaction.group.update).toHaveBeenCalledTimes(1)
})

it('skips a due link if the group closes after candidate selection and still reads expenses', async () => {
  jest
    .mocked(prisma.recurringExpenseLink.findMany)
    .mockResolvedValue([
      { id: 'due-link', currentFrameExpense: { groupId } },
    ] as never)
  jest.mocked(prisma.expense.findMany).mockResolvedValue([])
  await expect(getGroupExpenses(groupId)).resolves.toEqual([])
  expect(prisma.recurringExpenseLink.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        currentFrameExpense: { group: { closedAt: null } },
      }),
    }),
  )
  expect(transaction.recurringExpenseLink.findUnique).not.toHaveBeenCalled()
  expect(transaction.expense.create).not.toHaveBeenCalled()
  expect(transaction.recurringExpenseLink.update).not.toHaveBeenCalled()
})
