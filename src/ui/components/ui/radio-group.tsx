"use client"

import * as React from "react"
import { cn } from "cn"
import { RadioGroup as RadioGroupPrimitive } from "radix-ui"

function RadioGroup({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return <RadioGroupPrimitive.Root data-slot="radio-group" className={cn("grid gap-2", className)} {...props} />
}

/** An unstyled radio: the caller draws it (a card, a swatch); Radix gives role=radio, arrow keys and aria-checked. */
function RadioGroupItem({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return <RadioGroupPrimitive.Item data-slot="radio-group-item" className={cn("outline-none focus-visible:ring-3 focus-visible:ring-ring/50", className)} {...props} />
}

export { RadioGroup, RadioGroupItem }
