'use client'
import { useId } from 'react'
import { TextInput, type TextInputProps } from '../../../ui/Inputs.js'

export function ScheduleDateInput({ timeZone, ...props }: Omit<TextInputProps, 'id' | 'type'> & { timeZone?: string }) {
  const id = useId()
  return <TextInput {...props} id={id} type="datetime-local" step="60" help={timeZone || undefined} />
}
