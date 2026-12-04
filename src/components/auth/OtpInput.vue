<script setup lang="ts">
// Código de 6 dígitos en casillas separadas: avanza solo, retrocede con borrar, acepta pegar el código completo.
import { nextTick, ref, watch } from 'vue'

const props = withDefaults(defineProps<{ modelValue: string; largo?: number; disabled?: boolean; error?: boolean }>(), { largo: 6 })
const emit = defineEmits<{ 'update:modelValue': [v: string]; completo: [v: string] }>()

const casillas = ref<HTMLInputElement[]>([])
const digitos = ref<string[]>(Array.from({ length: props.largo }, (_, i) => props.modelValue[i] ?? ''))

watch(() => props.modelValue, (v) => { digitos.value = Array.from({ length: props.largo }, (_, i) => v[i] ?? '') })

function publicar() {
  const v = digitos.value.join('')
  emit('update:modelValue', v)
  if (v.length === props.largo) emit('completo', v)
}
const enfocar = (i: number) => nextTick(() => { casillas.value[Math.max(0, Math.min(props.largo - 1, i))]?.focus(); casillas.value[Math.max(0, Math.min(props.largo - 1, i))]?.select() })

function alEscribir(i: number, e: Event) {
  const limpio = (e.target as HTMLInputElement).value.replace(/\D/g, '')
  if (!limpio) { digitos.value[i] = ''; publicar(); return }
  // Si el navegador autocompleta el código completo en una casilla, se reparte
  limpio.split('').slice(0, props.largo - i).forEach((d, k) => { digitos.value[i + k] = d })
  publicar(); enfocar(i + limpio.length)
}
function alTeclear(i: number, e: KeyboardEvent) {
  if (e.key === 'Backspace' && !digitos.value[i] && i > 0) { digitos.value[i - 1] = ''; publicar(); enfocar(i - 1); e.preventDefault() }
  else if (e.key === 'ArrowLeft') { enfocar(i - 1); e.preventDefault() }
  else if (e.key === 'ArrowRight') { enfocar(i + 1); e.preventDefault() }
}
function alPegar(e: ClipboardEvent) {
  const t = (e.clipboardData?.getData('text') ?? '').replace(/\D/g, '').slice(0, props.largo)
  if (!t) return
  e.preventDefault()
  digitos.value = Array.from({ length: props.largo }, (_, i) => t[i] ?? '')
  publicar(); enfocar(t.length)
}
defineExpose({ enfocar: () => enfocar(0) })
</script>

<template>
  <div class="flex justify-between gap-2 sm:gap-3" role="group" aria-label="Código de verificación de 6 dígitos" @paste="alPegar">
    <input v-for="(_, i) in digitos" :key="i" :ref="(el) => { if (el) casillas[i] = el as HTMLInputElement }"
      :value="digitos[i]" :disabled="disabled" type="text" inputmode="numeric" :autocomplete="i === 0 ? 'one-time-code' : 'off'" maxlength="6"
      :aria-label="`Dígito ${i + 1}`"
      :class="['size-12 min-w-0 flex-1 rounded-xl border bg-white text-center text-xl font-semibold text-slate-900 shadow-sm outline-none transition sm:h-14',
        error ? 'border-red-400' : digitos[i] ? 'border-acc-500/70' : 'border-slate-300', 'focus:border-acc-500 focus:ring-2 focus:ring-acc-500/25 disabled:opacity-60']"
      @input="alEscribir(i, $event)" @keydown="alTeclear(i, $event)" @focus="($event.target as HTMLInputElement).select()" />
  </div>
</template>
