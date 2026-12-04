// Huawei: VLANs, Speed Profiles y Line Profiles — CRUD REAL contra la OLT (cada alta/baja ejecuta SSH
// y luego actualiza la caché en Supabase). Comandos verificados en 07-comandos-reales-olt-ont.md.
import { catalogRouter } from '../lib/catalog-router.ts'
import { asInt, asStr, optStr, cliSafe, HttpError } from '../lib/errors.ts'
import { conexion } from '../lib/olt.ts'
import { huaweiConfigurar, cmd } from '../ssh/huawei-client.ts'

export const oltVlans = catalogRouter({
  table: 'olt_vlans', brand: 'huawei', orderBy: 'vlan_id',
  validar: (b) => {
    const tipo = String(b.tipo ?? 'smart')
    if (!['smart', 'standard', 'mux'].includes(tipo)) throw new HttpError(400, 'Tipo de VLAN inválido')
    return { vlan_id: asInt(b.vlan_id, 'VLAN', 1, 4094), tipo, nombre: optStr(b.nombre, 60) }
  },
  crear: async (olt, d) => {
    const pasos = [`vlan ${d.vlan_id} ${d.tipo}`]
    if (d.nombre) pasos.push(`vlan desc ${d.vlan_id} description ${cliSafe(String(d.nombre), 'Nombre').replace(/ /g, '_')}`)
    await huaweiConfigurar(conexion(olt), pasos)
  },
  borrar: async (olt, f) => { await huaweiConfigurar(conexion(olt), [`undo vlan ${f.vlan_id}`]) },
})

export const oltSpeedProfiles = catalogRouter({
  table: 'olt_speed_profiles', brand: 'huawei', orderBy: 'profile_id',
  validar: (b) => ({
    profile_id: asInt(b.profile_id, 'ID de perfil', 3, 4000),
    nombre: cliSafe(asStr(b.nombre, 'Nombre', 60), 'Nombre'),
    upstream_kbps: asInt(b.upstream_kbps, 'Upstream (kbps)', 64, 10_000_000),
    downstream_kbps: asInt(b.downstream_kbps, 'Downstream (kbps)', 64, 10_000_000),
    prioridad: asInt(b.prioridad ?? 0, 'Prioridad', 0, 7),
    traffic_table_index: b.traffic_table_index === undefined || b.traffic_table_index === '' || b.traffic_table_index === null ? null : asInt(b.traffic_table_index, 'Traffic table', 0, 1000),
  }),
  // El plan comercial usa el MISMO ID para dba-profile y ont-lineprofile (07 §1.1).
  // DBA type4 (max, sin garantía) — type3/assured agota el presupuesto del puerto PON (07 §2.1).
  crear: async (olt, d) => {
    const id = Number(d.profile_id), nombre = String(d.nombre)
    await huaweiConfigurar(conexion(olt), [cmd.crearDba(id, nombre, Number(d.upstream_kbps)), ...cmd.crearLineProfile(id, nombre, id)], 45_000)
  },
  // Se borra el line-profile primero para liberar el bind-times del DBA (07 §2.2)
  borrar: async (olt, f) => {
    await huaweiConfigurar(conexion(olt), [cmd.borrarLineProfile(Number(f.profile_id)), cmd.borrarDba(Number(f.profile_id))])
  },
})

export const oltLineProfiles = catalogRouter({
  table: 'olt_line_profiles', brand: 'huawei', orderBy: 'profile_id', ocultar: ['acs_password'],
  validar: (b) => ({
    profile_id: asInt(b.profile_id, 'ID de perfil', 3, 4000),
    nombre: cliSafe(asStr(b.nombre, 'Nombre', 60), 'Nombre'),
    dba_profile_id: asInt(b.dba_profile_id, 'DBA profile ID', 0, 4000),
    acs_url: optStr(b.acs_url, 200), acs_username: optStr(b.acs_username, 60), acs_password: optStr(b.acs_password, 100),
    periodic_inform: b.periodic_inform === undefined ? true : !!b.periodic_inform,
    inform_interval: asInt(b.inform_interval ?? 300, 'Intervalo inform', 30, 86400),
  }),
  crear: async (olt, d) => {
    await huaweiConfigurar(conexion(olt), cmd.crearLineProfile(Number(d.profile_id), String(d.nombre), Number(d.dba_profile_id)), 45_000)
  },
  borrar: async (olt, f) => { await huaweiConfigurar(conexion(olt), [cmd.borrarLineProfile(Number(f.profile_id))]) },
})
