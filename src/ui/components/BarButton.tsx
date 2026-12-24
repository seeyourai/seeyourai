// A quiet button of the bar above an agent's chat on a computer (ChatBar.tsx): a shadcn Button in the bar's one size.

import type { ComponentProps } from 'react'
import { Button } from './ui/button.tsx'
import { cn } from '@/lib/utils'

export const BarButton = ({ className, ...p }: ComponentProps<typeof Button>) =>
  <Button type="button" variant="ghost" className={cn('h-7.5 gap-1.5 px-2.5 text-sm', className)} {...p} />
