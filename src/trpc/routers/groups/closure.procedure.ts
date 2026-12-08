import { setGroupClosed } from '@/lib/api'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

const groupClosureProcedure = baseProcedure.input(
  z.object({ groupId: z.string().min(1) }).strict(),
)

export const closeGroupProcedure = groupClosureProcedure.mutation(
  ({ input: { groupId } }) => setGroupClosed(groupId, true),
)

export const reopenGroupProcedure = groupClosureProcedure.mutation(
  ({ input: { groupId } }) => setGroupClosed(groupId, false),
)
