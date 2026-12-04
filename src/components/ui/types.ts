export interface Field {
  key: string
  label: string
  type?: 'text' | 'number' | 'password' | 'select' | 'checkbox' | 'textarea'
  required?: boolean
  default?: string | number | boolean
  placeholder?: string
  help?: string
  options?: { value: string | number; label: string }[]
  /** Carga las opciones desde la API (la URL puede usar {oltId}) */
  optionsUrl?: string
  optionValue?: string
  optionLabel?: (row: Record<string, unknown>) => string
  /** Solo se muestra si esta función devuelve true (según el resto del formulario) */
  showIf?: (form: Record<string, unknown>) => boolean
  min?: number
  max?: number
}
export interface Column {
  key: string
  label: string
  render?: (row: Record<string, unknown>) => string
  badge?: boolean
  class?: string
}
