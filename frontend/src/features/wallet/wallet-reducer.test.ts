import { describe, expect, it } from 'vitest'
import { initialWallet, walletReducer, type WalletState } from './wallet-reducer'

const ADDR = 'addr_test1qp2fh9xqmd9hxs3y8w9m4jjsq2ssjqp83dqsqnx4w5n5m7h24nga'
const connecting: WalletState = { status: 'connecting', name: 'lace', available: ['lace', 'eternl'] }
const connected: WalletState = { status: 'connected', name: 'lace', address: ADDR, available: ['lace', 'eternl'] }

describe('walletReducer', () => {
  it('starts unavailable until wallets are detected', () => {
    expect(initialWallet).toEqual({ status: 'unavailable', available: [] })
  })

  it('detects wallets: none keeps unavailable, some goes to disconnected', () => {
    expect(walletReducer(initialWallet, { type: 'detected', names: [] })).toEqual(initialWallet)
    expect(walletReducer(initialWallet, { type: 'detected', names: ['lace'] })).toEqual({ status: 'disconnected', available: ['lace'] })
  })

  it('a late detection does not disturb a live session', () => {
    expect(walletReducer(connected, { type: 'detected', names: ['lace'] })).toBe(connected)
    expect(walletReducer(connecting, { type: 'detected', names: [] })).toBe(connecting)
  })

  it('connect starts only from disconnected and only for an available wallet', () => {
    const disconnected: WalletState = { status: 'disconnected', available: ['lace', 'eternl'] }
    expect(walletReducer(disconnected, { type: 'connect', name: 'eternl' })).toEqual({ status: 'connecting', name: 'eternl', available: ['lace', 'eternl'] })
    expect(walletReducer(disconnected, { type: 'connect', name: 'nami' })).toBe(disconnected)
    expect(walletReducer(connected, { type: 'connect', name: 'eternl' })).toBe(connected)
    expect(walletReducer(connecting, { type: 'connect', name: 'eternl' })).toBe(connecting)
    expect(walletReducer(initialWallet, { type: 'connect', name: 'lace' })).toBe(initialWallet)
  })

  it('networkId 0 (preprod and preview share it) means connected', () => {
    expect(walletReducer(connecting, { type: 'connected', address: ADDR, networkId: 0 })).toEqual(connected)
  })

  it('any other networkId is wrong-network and keeps no address', () => {
    const next = walletReducer(connecting, { type: 'connected', address: 'addr1abc', networkId: 1 })
    expect(next).toEqual({ status: 'wrong-network', name: 'lace', available: ['lace', 'eternl'] })
    expect(JSON.stringify(next)).not.toContain('addr1abc')
  })

  it('ignores a connected event that was not requested', () => {
    const disconnected: WalletState = { status: 'disconnected', available: ['lace'] }
    expect(walletReducer(disconnected, { type: 'connected', address: ADDR, networkId: 0 })).toBe(disconnected)
    expect(walletReducer(connected, { type: 'connected', address: 'x', networkId: 0 })).toBe(connected)
  })

  it('a failed or refused connection goes back to disconnected', () => {
    expect(walletReducer(connecting, { type: 'connect-failed' })).toEqual({ status: 'disconnected', available: ['lace', 'eternl'] })
    expect(walletReducer(connected, { type: 'connect-failed' })).toBe(connected)
  })

  it('disconnect works from connecting, connected and wrong-network', () => {
    const wrong: WalletState = { status: 'wrong-network', name: 'lace', available: ['lace'] }
    expect(walletReducer(connected, { type: 'disconnect' })).toEqual({ status: 'disconnected', available: ['lace', 'eternl'] })
    expect(walletReducer(wrong, { type: 'disconnect' })).toEqual({ status: 'disconnected', available: ['lace'] })
    expect(walletReducer(connecting, { type: 'disconnect' })).toEqual({ status: 'disconnected', available: ['lace', 'eternl'] })
    expect(walletReducer(initialWallet, { type: 'disconnect' })).toBe(initialWallet)
  })
})
