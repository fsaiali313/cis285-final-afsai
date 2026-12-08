'use client'

import { GroupTabs } from '@/app/groups/[groupId]/group-tabs'
import { ShareButton } from '@/app/groups/[groupId]/share-button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useCurrentGroup } from './current-group-context'
import { GroupClosureControl } from './group-closure-control'

export const GroupHeader = () => {
  const { isLoading, groupId, group } = useCurrentGroup()

  const t = useTranslations('GroupClosure')

  return (
    <div className="flex flex-col justify-between gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-bold text-2xl">
          <Link href={`/groups/${groupId}`}>
            {isLoading ? (
              <Skeleton className="mt-1.5 mb-1.5 h-5 w-32" />
            ) : (
              <div className="flex">{group.name}</div>
            )}
          </Link>
        </h1>
        {group && (
          <GroupClosureControl
            groupId={groupId}
            closed={Boolean(group.closedAt)}
          />
        )}
      </div>
      {group?.closedAt && (
        <Alert role="status" className="border-amber-500">
          <AlertTitle>{t('closed')}</AlertTitle>
          <AlertDescription>{t('closedDescription')}</AlertDescription>
        </Alert>
      )}

      <div className="flex gap-2 justify-between">
        <GroupTabs groupId={groupId} />
        {group && <ShareButton group={group} />}
      </div>
    </div>
  )
}
