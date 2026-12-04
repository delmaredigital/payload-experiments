'use client'
import { useId } from 'react'
import { TextInput, type TextInputProps } from '../../../ui/Inputs.js'
import { SCHEDULE_COPY as C } from '../../copy/schedule.js'

export function ScheduleDateInput({ timeZone, ...props }: Omit<TextInputProps, 'id' | 'type'> & { timeZone: string }) {
  const id = useId()
  return <TextInput {...props} id={id} type="datetime-local" step="0.001" help={timeZone || C.noZone} />
}
