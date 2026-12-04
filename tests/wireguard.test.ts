import { generarLlaves, esLlaveWg, parseCidr, cidrTexto, solapan, siguienteIp, construirConf, parseListaCidr, validarNombre, validarEndpointHost, duracionASegundos, peerConectado, parseIp } from '../server/src/mikrotik/wireguard.ts'
import { createPrivateKey, createPublicKey } from 'node:crypto'
let f = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, x); if (!ok) f++ }
const lanza = (fn: () => unknown) => { try { fn(); return false } catch { return true } }

const k = generarLlaves()
t('llaves con formato WireGuard (44 chars base64)', esLlaveWg(k.privada) && esLlaveWg(k.publica) && k.privada !== k.publica)
// La pública debe derivar de la privada (si no, el túnel nunca levantaría)
const der = createPublicKey(createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', d: Buffer.from(k.privada, 'base64').toString('base64url'), x: Buffer.from(k.publica, 'base64').toString('base64url') }, format: 'jwk' })).export({ format: 'jwk' }).x
t('la pública corresponde a la privada', Buffer.from(der!, 'base64url').toString('base64') === k.publica)
t('llaves distintas cada vez', generarLlaves().privada !== k.privada)

const c = parseCidr('10.99.0.1/24')
t('cidr', cidrTexto(c) === '10.99.0.0/24' && c.difusion - c.red === 255)
t('cidr con host dentro de la red', cidrTexto(parseCidr('10.99.0.77/24')) === '10.99.0.0/24')
t('cidr inválidos rechazados', lanza(() => parseCidr('10.99.0.1')) && lanza(() => parseCidr('300.1.1.1/24')) && lanza(() => parseCidr('10.0.0.1/31')) && lanza(() => parseCidr('10.0.0.1/4')))
t('solapamiento', solapan(c, parseCidr('10.99.0.128/25')) && !solapan(c, parseCidr('10.99.1.1/24')) && solapan(c, parseCidr('10.0.0.1/8')))
t('siguiente IP salta router y usadas', siguienteIp(c, []) === '10.99.0.2' && siguienteIp(c, ['10.99.0.2', '10.99.0.3']) === '10.99.0.4')
t('red llena → error', lanza(() => siguienteIp(parseCidr('10.0.0.1/30'), ['10.0.0.2'])))
t('parseIp', parseIp('10.99.0.5/32') > 0 && lanza(() => parseIp('10.99.0')))

const conf = construirConf({ privada: k.privada, direccion: '10.99.0.2', dns: '1.1.1.1', publicaServidor: k.publica, psk: 'PSK', endpoint: 'vpn.ejemplo.com', puerto: 13231, allowedIps: ['10.99.0.0/24'], keepalive: 25 }, 'Peer x')
t('.conf completo', /\[Interface\][\s\S]*Address = 10\.99\.0\.2\/32[\s\S]*DNS = 1\.1\.1\.1[\s\S]*\[Peer\][\s\S]*Endpoint = vpn\.ejemplo\.com:13231[\s\S]*AllowedIPs = 10\.99\.0\.0\/24[\s\S]*PersistentKeepalive = 25/.test(conf) && conf.includes('PresharedKey = PSK'))
t('.conf IPv6 entre corchetes', construirConf({ privada: 'a', direccion: '10.0.0.2', publicaServidor: 'b', endpoint: '2001:db8::1', puerto: 1, allowedIps: ['0.0.0.0/0'], keepalive: 0 }, 'x').includes('Endpoint = [2001:db8::1]:1'))

t('lista de redes', parseListaCidr('192.168.1.0/24, 10.1.1.5', 'R').join() === '192.168.1.0/24,10.1.1.5/32' && lanza(() => parseListaCidr('foo', 'R')) && lanza(() => parseListaCidr('1.1.1.1/33', 'R')))
t('nombres', validarNombre('wg-noc_1') === 'wg-noc_1' && lanza(() => validarNombre('con espacio')) && lanza(() => validarNombre('a'.repeat(16))) && lanza(() => validarNombre('x\ny')))
t('endpoint sin inyección', validarEndpointHost('vpn.ejemplo.com') && lanza(() => validarEndpointHost('a.com\nPostUp=rm')) && lanza(() => validarEndpointHost('a.com:123')))

t('duración RouterOS', duracionASegundos('1m30s') === 90 && duracionASegundos('2h5m') === 7500 && duracionASegundos('') === null)
t('peer conectado ≤3 min', peerConectado('45s') && peerConectado('2m50s') && !peerConectado('5m') && !peerConectado(undefined))
console.log(f ? `${f} FALLOS` : 'Todo OK'); process.exit(f ? 1 : 0)
