import { useToast } from '@/components/ui/use-toast'
import { trpc } from '@/trpc/client'
import { TRPCClientError } from '@trpc/client'
import { useTranslations } from 'next-intl'

export function useClosedExpenseError(groupId: string) {
  const utils = trpc.useUtils()
  const t = useTranslations('GroupClosure')
  const { toast } = useToast()

  return (error: unknown) => {
    if (
      !(error instanceof TRPCClientError) ||
      error.data?.code !== 'PRECONDITION_FAILED'
    ) {
      throw error
    }
    toast({
      title: t('closed'),
      description: t('expenseError'),
      variant: 'destructive',
    })
    void utils.groups.get.invalidate({ groupId })
    return false
  }
}
