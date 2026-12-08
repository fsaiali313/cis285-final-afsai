'use client'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

export function GroupClosureControl({
  groupId,
  closed,
}: {
  groupId: string
  closed: boolean
}) {
  const t = useTranslations('GroupClosure')
  const [open, setOpen] = useState(false)
  const utils = trpc.useUtils()
  const close = trpc.groups.close.useMutation()
  const reopen = trpc.groups.reopen.useMutation()
  const mutation = closed ? reopen : close
  const action = closed ? t('reopen') : t('close')

  async function confirm() {
    try {
      const result = await mutation.mutateAsync({ groupId })
      utils.groups.get.setData({ groupId }, (data) =>
        data?.group
          ? { group: { ...data.group, closedAt: result.closedAt } }
          : data,
      )
      setOpen(false)
      void utils.groups.get.invalidate({ groupId })
      if (result.closedAt === null) {
        void utils.groups.expenses.list.invalidate({ groupId })
        void utils.groups.balances.list.invalidate({ groupId })
        void utils.groups.balances.forUser.invalidate()
        void utils.groups.stats.overview.invalidate({ groupId })
        void utils.groups.stats.categoryExpenses.invalidate({ groupId })
        void utils.groups.stats.monthExpenses.invalidate({ groupId })
      }
    } catch {
      // The mutation error is rendered in the dialog.
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (mutation.isPending) return
        mutation.reset()
        setOpen(nextOpen)
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {action}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {closed ? t('reopenTitle') : t('closeTitle')}
          </DialogTitle>
          <DialogDescription>
            {closed ? t('reopenDescription') : t('closeDescription')}
          </DialogDescription>
        </DialogHeader>
        {mutation.isError && (
          <p role="alert" className="text-sm text-destructive">
            {t('stateError')}
          </p>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary" disabled={mutation.isPending}>
              {t('cancel')}
            </Button>
          </DialogClose>
          <Button onClick={confirm} disabled={mutation.isPending}>
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
