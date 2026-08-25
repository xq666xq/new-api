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
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

import { createProxyPool, updateProxyPool } from '../api'
import { PROXY_POOL_STATUSES, SUCCESS_MESSAGES } from '../constants'
import {
  PROXY_POOL_FORM_DEFAULT_VALUES,
  getProxyPoolFormSchema,
  transformFormDataToPayload,
  transformProxyPoolToFormDefaults,
  type ProxyPoolFormValues,
} from '../lib'
import type { ProxyPoolEntry } from '../types'
import { useProxyPool } from './proxy-pool-provider'

type ProxyPoolMutateDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: ProxyPoolEntry
}

export function ProxyPoolMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: ProxyPoolMutateDrawerProps) {
  const { t } = useTranslation()
  const isUpdate = !!currentRow
  const { triggerRefresh } = useProxyPool()
  const [isSubmitting, setIsSubmitting] = useState(false)

  const form = useForm<ProxyPoolFormValues>({
    resolver: zodResolver(getProxyPoolFormSchema(t)),
    defaultValues: PROXY_POOL_FORM_DEFAULT_VALUES,
  })

  // The list endpoint already returns the full row, so editing needs no extra
  // fetch — reset straight from the selected row.
  useEffect(() => {
    if (!open) return
    form.reset(
      currentRow
        ? transformProxyPoolToFormDefaults(currentRow)
        : PROXY_POOL_FORM_DEFAULT_VALUES
    )
  }, [open, currentRow, form])

  const onSubmit = async (data: ProxyPoolFormValues) => {
    setIsSubmitting(true)
    try {
      const payload = transformFormDataToPayload(data)
      const result =
        isUpdate && currentRow
          ? await updateProxyPool({ ...payload, id: currentRow.id })
          : await createProxyPool(payload)

      if (result.success) {
        toast.success(
          t(
            isUpdate
              ? SUCCESS_MESSAGES.PROXY_UPDATED
              : SUCCESS_MESSAGES.PROXY_CREATED
          )
        )
        onOpenChange(false)
        triggerRefresh()
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const referencedChannelCount = currentRow?.channel_count ?? 0

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) form.reset()
      }}
    >
      <SheetContent className={sideDrawerContentClassName('sm:max-w-[600px]')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isUpdate ? t('Update Proxy') : t('Add Proxy')}
          </SheetTitle>
          <SheetDescription>
            {isUpdate
              ? t(
                  'Update this proxy. Channels referencing it pick up the change.'
                )
              : t('Add a proxy that channels can reference by name.')}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            id='proxy-pool-form'
            onSubmit={form.handleSubmit(onSubmit)}
            className={sideDrawerFormClassName()}
          >
            <fieldset disabled={isSubmitting} className='contents'>
              <SideDrawerSection>
                <FormField
                  control={form.control}
                  name='name'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Name')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder={t('Enter a name')} />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Shown when selecting a proxy while editing a channel'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='url'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Proxy Address')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder={t('socks5://user:pass@host:port')}
                        />
                      </FormControl>
                      <FormDescription>
                        {isUpdate && referencedChannelCount > 0
                          ? t(
                              'Changing this address immediately affects {{count}} channels using this proxy',
                              { count: referencedChannelCount }
                            )
                          : t(
                              'Supports HTTP, HTTPS, SOCKS5, and SOCKS5H. Do not include a path.'
                            )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='status'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Status')}</FormLabel>
                      <FormControl>
                        <Select
                          value={String(field.value)}
                          onValueChange={(value) =>
                            field.onChange(Number(value))
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.values(PROXY_POOL_STATUSES).map(
                              (config) => (
                                <SelectItem
                                  key={config.value}
                                  value={String(config.value)}
                                >
                                  {t(config.labelKey)}
                                </SelectItem>
                              )
                            )}
                          </SelectContent>
                        </Select>
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Label only. Channels referencing this proxy keep using it regardless of status.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='tag'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Tag')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder={t('Optional, e.g. region or provider')}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='remark'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Remark')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder={t('Optional')} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </SideDrawerSection>
            </fieldset>
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose render={<Button variant='outline' />}>
            {t('Close')}
          </SheetClose>
          <Button form='proxy-pool-form' type='submit' disabled={isSubmitting}>
            {isSubmitting ? t('Saving...') : t('Save changes')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
