import { DocumentThumbnail } from '@/components/expense-documents-input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Locale } from '@/i18n/request'
import { getCurrency } from '@/lib/currency'
import { getExpenseShares } from '@/lib/shares'
import {
  formatCurrency,
  formatDateOnly,
  getCurrencyFromGroup,
} from '@/lib/utils'
import { AppRouterOutput } from '@/trpc/routers/_app'
import { useLocale, useTranslations } from 'next-intl'

export function ReadOnlyExpense({
  group,
  expense,
}: {
  group: NonNullable<AppRouterOutput['groups']['get']['group']>
  expense: AppRouterOutput['groups']['expenses']['get']['expense']
}) {
  const t = useTranslations('ExpenseForm')
  const closure = useTranslations('GroupClosure')
  const locale = useLocale() as Locale
  const currency = getCurrencyFromGroup(group)
  const kind = expense.amount < 0 ? 'Income' : 'Expense'
  const recurrence = {
    NONE: 'none',
    DAILY: 'daily',
    WEEKLY: 'weekly',
    MONTHLY: 'monthly',
    YEARLY: 'yearly',
  } as const
  const details = [
    [
      t(`${kind}.DateField.label`),
      formatDateOnly(expense.expenseDate, locale, { dateStyle: 'medium' }),
    ],
    [t('amountField.label'), formatCurrency(currency, expense.amount, locale)],
    [t(`${kind}.paidByField.label`), expense.paidBy.name],
    [t('categoryField.label'), expense.category?.name],
    [
      t('Expense.recurrenceRule.label'),
      t(
        `Expense.recurrenceRule.${recurrence[expense.recurrenceRule ?? 'NONE']}`,
      ),
    ],
    [t('notesField.label'), expense.notes],
  ]
  if (expense.originalCurrency && expense.originalAmount != null) {
    details.push([
      t(
        expense.isReimbursement
          ? 'originalAmountField.repaymentLabel'
          : 'originalAmountField.label',
      ),
      formatCurrency(
        getCurrency(expense.originalCurrency, locale),
        expense.originalAmount,
        locale,
      ),
    ])
  }
  if (expense.conversionRate != null) {
    details.push([
      t('conversionRateField.label'),
      expense.conversionRate.toString(),
    ])
  }
  const shares = getExpenseShares(expense)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{expense.title}</CardTitle>
        {expense.isReimbursement && <p>{t('reimbursement')}</p>}
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid gap-4 sm:grid-cols-2">
          {details
            .filter(([, value]) => value)
            .map(([label, value]) => (
              <div key={label}>
                <dt className="font-medium">{label}</dt>
                <dd className="whitespace-pre-wrap break-words">{value}</dd>
              </div>
            ))}
          <div>
            <dt className="font-medium">{t(`${kind}.paidFor.title`)}</dt>
            <dd>
              <ul>
                {Array.from(shares, ([id, amount]) => (
                  <li key={id}>
                    {group.participants.find((p) => p.id === id)?.name} ·{' '}
                    {formatCurrency(currency, amount, locale)}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
        {expense.documents.length > 0 && (
          <section>
            <h2 className="mb-2 font-medium">{closure('savedAttachments')}</h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {expense.documents.map((document) => (
                <DocumentThumbnail
                  key={document.id}
                  document={document}
                  documents={expense.documents}
                />
              ))}
            </div>
          </section>
        )}
      </CardContent>
    </Card>
  )
}
