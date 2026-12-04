// Servidor de prueba que habla la API binaria de RouterOS (palabras con prefijo de longitud) — solo para tests.
import net from 'node:net'

function codificar(palabras: string[]): Buffer {
  const partes: Buffer[] = []
  for (const w of [...palabras, '']) {
    const b = Buffer.from(w, 'utf8')
    if (b.length < 0x80) partes.push(Buffer.from([b.length]))
    else if (b.length < 0x4000) partes.push(Buffer.from([(b.length >> 8) | 0x80, b.length & 0xff]))
    else throw new Error('palabra demasiado larga para el fake')
    partes.push(b)
  }
  return Buffer.concat(partes)
}

function decodificar(buf: Buffer): { frases: string[][]; resto: Buffer } {
  const frases: string[][] = []
  let actual: string[] = []
  let i = 0, ultimo = 0
  while (i < buf.length) {
    let len = buf[i]!, n = 1
    if (len & 0x80) { if (i + 1 >= buf.length) break; len = ((len & 0x3f) << 8) | buf[i + 1]!; n = 2 }
    if (i + n + len > buf.length) break
    const w = buf.subarray(i + n, i + n + len).toString('utf8')
    i += n + len
    if (len === 0) { frases.push(actual); actual = []; ultimo = i } else actual.push(w)
  }
  return { frases, resto: buf.subarray(ultimo) }
}

export interface FakeRouter {
  close: () => void
  addressList: { '.id': string; list: string; address: string; comment: string }[]
  users: { '.id': string; name: string; group: string; disabled: string; password: string }[]
  puerto: number
}

export async function startFakeRouterOS(port: number, opts: { user: string; password: string }): Promise<FakeRouter> {
  const estado: Omit<FakeRouter, 'close' | 'puerto'> = {
    addressList: [],
    users: [
      { '.id': '*1', name: opts.user, group: 'full', disabled: 'false', password: opts.password },
      { '.id': '*2', name: 'tecnico', group: 'read', disabled: 'false', password: 'x' },
    ],
  }
  let seq = 16
  const srv = net.createServer((sock) => {
    let pend: Buffer = Buffer.alloc(0)
    sock.on('error', () => undefined)
    sock.on('data', (d) => {
      const { frases, resto } = decodificar(Buffer.concat([pend, d])); pend = resto
      for (const fr of frases) {
        const [cmd, ...args] = fr
        const tag = args.find((a) => a.startsWith('.tag='))
        const attrs = args.filter((a) => !a.startsWith('.tag='))
        const t = tag ? [tag] : []
        const re = (o: Record<string, string>) => sock.write(codificar(['!re', ...Object.entries(o).map(([k, v]) => `=${k}=${v}`), ...t]))
        const done = (extra: string[] = []) => sock.write(codificar(['!done', ...extra, ...t]))
        const val = (k: string) => attrs.find((a) => a.startsWith(`=${k}=`))?.slice(k.length + 2)
        const q = (k: string) => attrs.find((a) => a.startsWith(`?${k}=`))?.slice(k.length + 2)

        if (cmd === '/login') {
          // el login valida contra los usuarios vivos (un cambio de contraseña debe reflejarse)
          if (estado.users.some((u) => u.name === val('name') && u.password === val('password') && u.disabled !== 'true')) done()
          else sock.write(codificar(['!trap', '=message=invalid user name or password (6)', ...t]).subarray(0)), done()
        } else if (cmd === '/system/identity/print') { re({ name: 'RB-FAKE' }); done() }
        else if (cmd === '/ppp/secret/print') { re({ '.id': '*A', name: 'cliente1', service: 'pppoe', profile: 'plan10', password: 'SECRETO-PPP', disabled: 'false' }); done() }
        else if (cmd === '/user/print') {
          const id = q('.id')
          for (const u of estado.users.filter((x) => !id || x['.id'] === id)) re({ '.id': u['.id'], name: u.name, group: u.group, disabled: u.disabled })
          done()
        } else if (cmd === '/user/set') {
          const u = estado.users.find((x) => x['.id'] === val('.id'))
          if (u) { if (val('password')) u.password = val('password')!; if (val('disabled')) u.disabled = val('disabled') === 'yes' ? 'true' : 'false' }
          done()
        } else if (cmd === '/ip/firewall/address-list/print') {
          for (const e of estado.addressList.filter((x) => (!q('list') || x.list === q('list')) && (!q('address') || x.address === q('address')))) re(e)
          done()
        } else if (cmd === '/ip/firewall/address-list/add') {
          const id = `*${(seq++).toString(16).toUpperCase()}`
          estado.addressList.push({ '.id': id, list: val('list')!, address: val('address')!, comment: val('comment') ?? '' })
          done([`=ret=${id}`])
        } else if (cmd === '/ip/firewall/address-list/remove') {
          const i = estado.addressList.findIndex((x) => x['.id'] === val('.id'))
          if (i >= 0) estado.addressList.splice(i, 1)
          done()
        } else if (cmd === '/ipv6/firewall/filter/print') { re({ '.id': '*B', chain: 'forward', action: 'drop', disabled: 'false' }); done() }
        else if (cmd === '/ipv6/firewall/filter/set' || cmd === '/ipv6/firewall/filter/remove') done()
        else { sock.write(codificar(['!trap', '=message=no such command', ...t])); done() }
      }
    })
  })
  await new Promise<void>((r) => srv.listen(port, '127.0.0.1', () => r()))
  return Object.assign(estado, { puerto: port, close: () => srv.close() }) as FakeRouter
}

/** Acepta conexiones y nunca responde: reproduce el bug de connect() colgado. */
export async function startAgujeroNegro(port: number): Promise<{ close: () => void }> {
  const socks = new Set<net.Socket>()
  const srv = net.createServer((s) => { socks.add(s); s.on('error', () => undefined); s.on('close', () => socks.delete(s)) })
  await new Promise<void>((r) => srv.listen(port, '127.0.0.1', () => r()))
  return { close: () => { for (const s of socks) s.destroy(); srv.close() } }
}
