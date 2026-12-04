<script setup lang="ts">
import Badge from '@/components/ui/Badge.vue'
import type { Column } from '@/components/ui/types'

defineProps<{ columns: Column[]; rows: Record<string, unknown>[]; vacio?: string; clickable?: boolean }>()
defineEmits<{ row: [Record<string, unknown>] }>()

const celda = (c: Column, r: Record<string, unknown>) => (c.render ? c.render(r) : (r[c.key] ?? '—'))
</script>

<template>
  <div class="overflow-x-auto">
    <table class="w-full text-sm">
      <thead>
        <tr class="border-b text-left text-xs uppercase text-slate-500">
          <th v-for="c in columns" :key="c.key" class="py-2 pr-4">{{ c.label }}</th>
          <th v-if="$slots.acciones" />
        </tr>
      </thead>
      <tbody>
        <tr v-for="(r, i) in rows" :key="(r.id as string) ?? i" :class="['border-b border-slate-100', clickable && 'cursor-pointer hover:bg-slate-50']" @click="$emit('row', r)">
          <td v-for="c in columns" :key="c.key" :class="['py-2 pr-4', c.class]">
            <Badge v-if="c.badge" :valor="String(celda(c, r))" />
            <template v-else>{{ celda(c, r) }}</template>
          </td>
          <td v-if="$slots.acciones" class="text-right" @click.stop><slot name="acciones" :row="r" /></td>
        </tr>
        <tr v-if="!rows.length"><td :colspan="columns.length + 1" class="py-6 text-center text-slate-500">{{ vacio ?? 'Sin datos.' }}</td></tr>
      </tbody>
    </table>
  </div>
</template>
