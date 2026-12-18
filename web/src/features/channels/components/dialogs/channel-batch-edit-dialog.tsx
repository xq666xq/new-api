/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useMemo, useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Form } from '@/components/ui/form'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  SecureVerificationDialog,
  useSecureVerification,
} from '@/features/auth/secure-verification'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'
import {
  getServerErrorMessage,
  getServerErrorSources,
} from '@/lib/server-error-message'

import { batchEditChannels, getBatchChannelDetails } from '../../api'
import { CHANNEL_TYPE_ADVANCED_CUSTOM } from '../../lib/advanced-custom'
import {
  channelsQueryKeys,
  invalidateChannelRoutingQueries,
} from '../../lib/channel-actions'
import {
  batchEditSchema,
  changedFields,
  channelEdits,
  fields,
  initialDraft,
  sensitiveFields,
  useBatchEditLabels,
  type BatchChannel,
  type BatchEditForm,
  type ChannelEdits,
  type ChannelEditPreview,
  type Draft,
  type Field,
} from '../../lib/channel-batch-edit'
import { ChannelBatchEditFields } from './channel-batch-edit-fields'
import {
  PassthroughWarningDialog,
  type PassthroughKind,
} from './passthrough-warning-dialog'

type Props = {
  channels: { id: number }[]
  canEditSensitive: boolean
  onClose: () => void
  onSaved: () => void
}
type EditorProps = Omit<Props, 'channels'> & { channels: BatchChannel[] }
type Review = ChannelEditPreview & {
  edits: ChannelEdits[]
  warnings: PassthroughKind[]
  rows: Draft[]
}

export function ChannelBatchEditDialog(props: Props) {
  const { t } = useTranslation()
  const ids = props.channels.map((ch) => ch.id)
  const query = useQuery({
    queryKey: ['channel-batch-details', ids, props.canEditSensitive],
    queryFn: () => getBatchChannelDetails(ids),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  })
  if (query.data) return <Editor {...props} channels={query.data} />
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={t('Batch Edit')}
    >
      {query.isError ? (
        <ErrorState
          description={getServerErrorMessage(query.error)}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <LoadingState />
      )}
    </Dialog>
  )
}

function Editor({ channels, canEditSensitive, onClose, onSaved }: EditorProps) {
  const { t } = useTranslation()
  const { labels, describe, locale, previewLabel } = useBatchEditLabels()
  const client = useQueryClient()
  const verification = useSecureVerification()
  const original = useMemo(() => channels.map(initialDraft), [channels])
  const schema = useMemo(() => batchEditSchema(original), [original])
  const form = useForm<BatchEditForm>({
    defaultValues: { rows: original },
    resolver: zodResolver(schema),
  })
  const rows = useWatch({ control: form.control, name: 'rows' })
  const changed = rows.map((row, i) => changedFields(original[i], row))
  const dirty = changed.filter((list) => list.length).length
  const available = fields.filter(
    (field) => canEditSensitive || !sensitiveFields.includes(field)
  )
  const [tab, setTab] = useState<Field>('name')
  // Duplicate request names cannot be represented by a JSON object. Keep the
  // visual rows mounted until the user corrects or resets their mapping draft.
  const panels = [tab]
  if (
    tab !== 'model_mapping' &&
    changed.some((list) => list.includes('model_mapping'))
  ) {
    panels.push('model_mapping')
  }
  const [review, setReview] = useState<Review | null>(null)
  const [discard, setDiscard] = useState(false)
  const [invalidID, setInvalidID] = useState<number>()
  const warning = review?.warnings[0]
  const formId = useId()
  const editorRef = useRef<HTMLFormElement>(null)
  const focusRow = (i: number, field: Field, invalid = false) => {
    const id = channels[i].id
    // Keep focus inside the dialog when the originating tab unmounts so its
    // focus manager does not move focus back from the destination row.
    editorRef.current?.focus({ preventScroll: true })
    setInvalidID(invalid ? id : undefined)
    setTab(field)
    requestAnimationFrame(() => {
      const row = editorRef.current?.querySelector<HTMLElement>(
        `#batch-row-${field}-${id}`
      )
      row?.focus({ preventScroll: true })
      row?.scrollIntoView?.({ block: 'center' })
    })
  }
  const mutation = useMutation({
    mutationFn: ({
      edits,
      revision,
      proof,
    }: {
      edits: ChannelEdits[]
      revision?: string
      proof?: string
      rows: Draft[]
    }) => batchEditChannels(edits, revision, proof),
    gcTime: 0,
    retry: false,
    meta: { errorToast: false },
    onSuccess: (data, { edits, revision, rows }) => {
      if (!data.changes.length) {
        setReview(null)
        toast.info(t('No changes made'))
        return
      }
      if (!revision) {
        if (!data.revision) {
          toast.error(t('Failed to update channel'))
          return
        }
        const warnings: PassthroughKind[] = []
        for (const field of [
          'pass_through_body_enabled',
          'pass_through_headers',
        ] as const) {
          if (
            data.changes.some(
              (change) =>
                change.fields.includes(field) &&
                edits.find((e) => e.id === change.id)?.[field]
            )
          ) {
            warnings.push(field === 'pass_through_headers' ? 'headers' : 'body')
          }
        }
        setReview({ ...data, edits, rows, warnings })
        return
      }
      invalidateChannelRoutingQueries(client)
      if (edits.some((edit) => edit.monitor)) {
        void client.invalidateQueries({ queryKey: ['channel-monitor'] })
      }
      void client.invalidateQueries({ queryKey: channelsQueryKeys.details() })
      if (edits.some((e) => e.proxy)) {
        void client.invalidateQueries({ queryKey: ['proxy-pool'] })
        void client.invalidateQueries({ queryKey: ['proxy-pool-channels'] })
      }
      toast.success(
        t('Batch updated {{count}} channels', { count: data.changes.length })
      )
      onSaved()
    },
    onError: (error, { edits }) => {
      setReview(null)
      const source = getServerErrorSources(error).find(
        (s) => typeof s.channel_id === 'number'
      )
      const i = channels.findIndex((ch) => ch.id === source?.channel_id)
      if (i >= 0) {
        const e = edits.find((e) => e.id === channels[i].id)
        let field = changed[i][0] ?? tab
        if (e?.type) field = 'type'
        if (e?.key) field = 'key'
        focusRow(i, field, true)
      }
      handleServerError(error, t('Failed to update channel'))
    },
  })
  const busy = mutation.isPending || verification.isActive
  const close = () => {
    if (!busy) {
      if (dirty) setDiscard(true)
      else onClose()
    }
  }
  const preview = form.handleSubmit(
    ({ rows }) => {
      if (busy || review || !dirty) return
      setInvalidID(undefined)
      mutation.mutate({ edits: channelEdits(channels, original, rows), rows })
    },
    (errors) => {
      for (const [i] of channels.entries()) {
        const field = available.find((f) => errors.rows?.[i]?.[f])
        if (field) {
          focusRow(i, field, true)
          break
        }
      }
    }
  )
  const apply = async () => {
    if (!review || busy || warning) return
    const { edits, rows, revision } = review
    let proof: string | undefined
    if (edits.some((edit) => edit.key || edit.type)) {
      try {
        const token = await verification.requestVerification({
          scope: 'channel.batch.write',
          context: { revision },
          title: t('Verify channel changes'),
          description: t(
            'Confirm your identity to change channel types or API keys.'
          ),
        })
        if (!token) return
        proof = token.proof_token
      } catch (error) {
        handleServerError(AuthOperationError.from(error))
        return
      }
    }
    mutation.mutate({ edits, revision, proof, rows })
  }
  const ready = review && !warning
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close()
        }}
        initialFocus={false}
        title={ready ? t('Review selected changes') : t('Batch Edit')}
        description={t(
          'Changes affect {{affected}} of {{selected}} selected channels.',
          {
            affected: formatNumber(
              ready ? review.changes.length : dirty,
              locale
            ),
            selected: formatNumber(channels.length, locale),
          }
        )}
        contentClassName='sm:max-w-[min(96vw,76rem)]'
        contentHeight='min(68dvh,48rem)'
        showCloseButton={!busy}
        footer={
          <>
            <Button
              variant='outline'
              type='button'
              onClick={ready ? () => setReview(null) : close}
              disabled={busy}
            >
              {ready ? t('Back') : t('Cancel')}
            </Button>
            {ready ? (
              <Button type='button' onClick={apply} disabled={busy}>
                {t('Apply changes')}
              </Button>
            ) : (
              <Button
                type='submit'
                form={formId}
                disabled={busy || !dirty || !!warning}
              >
                {t('Preview changes')}
              </Button>
            )}
          </>
        }
      >
        {ready ? (
          <StaticDataTable
            tableClassName='table-fixed min-w-[540px]'
            data={review.changes.flatMap((change) =>
              change.fields.map((field) => ({
                field,
                i: channels.findIndex((ch) => ch.id === change.id),
              }))
            )}
            getRowKey={(r) => `${r.i}-${r.field}`}
            columns={[
              {
                id: 'channel',
                header: t('Channel'),
                cell: ({ i }) => `#${channels[i].id} · ${channels[i].name}`,
              },
              {
                id: 'field',
                header: t('Field'),
                cellClassName: 'wrap-anywhere whitespace-normal',
                cell: ({ field, i }) =>
                  previewLabel(field, review.rows[i].type),
              },
              {
                id: 'before',
                header: t('Previous value'),
                cell: ({ i, field }) => (
                  <div className='text-muted-foreground wrap-anywhere whitespace-pre-line'>
                    {field === 'monitor' && !channels[i].monitor
                      ? t('Not configured')
                      : describe(original[i], field, channels[i])}
                  </div>
                ),
              },
              {
                id: 'after',
                header: t('New value'),
                cell: ({ i, field }) => (
                  <div className='wrap-anywhere whitespace-pre-line'>
                    {describe(review.rows[i], field, channels[i])}
                  </div>
                ),
              },
            ]}
          />
        ) : (
          <Form {...form}>
            <form
              ref={editorRef}
              tabIndex={-1}
              id={formId}
              onSubmit={preview}
              noValidate
            >
              <fieldset disabled={busy || !!warning} className='min-w-0'>
                <Tabs
                  value={tab}
                  onValueChange={(value) => setTab(value as Field)}
                >
                  <TabsList
                    aria-label={t('Field')}
                    className='bg-muted sticky top-0 z-10 w-full flex-wrap justify-start gap-1 p-1 group-data-horizontal/tabs:h-auto'
                  >
                    {available.map((field) => {
                      const count = changed.filter((list) =>
                        list.includes(field)
                      ).length
                      return (
                        <TabsTrigger
                          className='h-8 flex-none px-1.5'
                          aria-label={labels[field]}
                          key={field}
                          value={field}
                        >
                          {labels[field]}
                          {count > 0 && (
                            <span className='bg-primary text-primary-foreground rounded-full px-1.5 text-xs'>
                              {formatNumber(count, locale)}
                            </span>
                          )}
                        </TabsTrigger>
                      )
                    })}
                  </TabsList>
                  {panels.map((field) => (
                    <TabsContent
                      key={field}
                      value={field}
                      keepMounted={field === 'model_mapping'}
                    >
                      <ChannelBatchEditFields
                        field={field}
                        channels={channels}
                        original={original}
                        changed={changed}
                        invalidID={invalidID}
                        onViewRow={focusRow}
                      />
                    </TabsContent>
                  ))}
                </Tabs>
              </fieldset>
            </form>
          </Form>
        )}
      </Dialog>
      <ConfirmDialog
        open={discard}
        onOpenChange={setDiscard}
        title={t('Unsaved changes')}
        desc={t('Discard unsaved changes?')}
        confirmText={t('Discard changes')}
        destructive
        handleConfirm={onClose}
      />
      <SecureVerificationDialog {...verification.dialogProps} />
      {warning && review && (
        <PassthroughWarningDialog
          key={warning}
          open
          kind={warning}
          channelType={
            review.rows.some((ch) => ch.type === CHANNEL_TYPE_ADVANCED_CUSTOM)
              ? CHANNEL_TYPE_ADVANCED_CUSTOM
              : channels[0].type
          }
          onOpenChange={(open) => {
            if (!open) setReview(null)
          }}
          handleConfirm={() =>
            setReview({ ...review, warnings: review.warnings.slice(1) })
          }
        />
      )}
    </>
  )
}
