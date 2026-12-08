import { prisma } from '@/lib/prisma'

const groupId = 'final-demo'
const participants = [
  { id: 'final-demo-ali', name: 'Ali' },
  { id: 'final-demo-maya', name: 'Maya' },
  { id: 'final-demo-jordan', name: 'Jordan' },
]
const expenses = [
  {
    id: 'final-demo-stay',
    title: 'Cabin for the weekend',
    amount: 28500,
    categoryId: 32,
    payer: participants[0],
    daysAgo: 4,
  },
  {
    id: 'final-demo-train',
    title: 'Round-trip train tickets',
    amount: 12600,
    categoryId: 29,
    payer: participants[1],
    daysAgo: 3,
  },
  {
    id: 'final-demo-groceries',
    title: 'Groceries for two breakfasts',
    amount: 4736,
    categoryId: 9,
    payer: participants[2],
    daysAgo: 2,
  },
  {
    id: 'final-demo-dinner',
    title: 'Dinner after the hike',
    amount: 8350,
    categoryId: 8,
    payer: participants[0],
    daysAgo: 1,
  },
]

async function seedDemo() {
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)

  // Seed the complete fixture in one write. Preserve any demo edits on rerun.
  const group = await prisma.group.upsert({
    where: { id: groupId },
    update: {},
    create: {
      id: groupId,
      name: 'Weekend cabin trip',
      currency: '$',
      currencyCode: 'USD',
      participants: { create: participants },
      expenses: {
        create: expenses.map(({ payer, daysAgo, ...expense }) => {
          const expenseDate = new Date(today)
          expenseDate.setUTCDate(expenseDate.getUTCDate() - daysAgo)
          return {
            ...expense,
            expenseDate,
            paidById: payer.id,
            paidFor: {
              create: participants.map(({ id }) => ({ participantId: id })),
            },
          }
        }),
      },
    },
    include: { _count: { select: { participants: true, expenses: true } } },
  })

  console.log(
    `/groups/${group.id} · ${group._count.participants} participants · ${group._count.expenses} expenses · ${group.closedAt ? 'closed' : 'open'}`,
  )
}

seedDemo()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
