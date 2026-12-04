import 'dotenv/config'
import { supabaseAdmin as db } from './lib/supabase.ts'
import { conexion, type OltRow } from './lib/olt.ts'
import { huaweiLeer, limpiarPaginacion } from './ssh/huawei-client.ts'
const olt = (await db.from('olt_devices').select('*').limit(1).single()).data as OltRow
const intentos: [string, string[]][] = [['eth 0/19', ['0', '1', '2', '3']], ['mpu 0/10', ['0', '1', '2', '3']], ['mpu 0/9', ['0', '1']]]
for (const [itf, puertos] of intentos) {
  for (const p of puertos) {
    try {
      const r = await huaweiLeer(conexion(olt), [`interface ${itf}`, { send: `display port state ${p}`, timeoutMs: 15_000 }, 'quit'], 25_000)
      const t = limpiarPaginacion(r[1]!.salida).replace(/\n\s*\n/g, '\n').split('\n').filter((l) => /(link state|speed|port state|^\s*Port|Error|Failure|Unknown|Parameter|Optical|duplex|Link)/i.test(l) && !/Command/.test(l)).slice(0, 5).join(' | ')
      console.log(itf + ' puerto ' + p + ' → ' + (t || '(sin datos)'))
    } catch (e) { console.log(itf + ' puerto ' + p + ' ERR ' + (e as Error).message.slice(0, 80)) }
  }
}
