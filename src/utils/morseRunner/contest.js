/*
 * Ported from VE3NEA/MorseRunner (Contest.pas, Station.pas, MyStn.pas, DxStn.pas,
 * DxOper.pas, QrnStn.pas, QrmStn.pas, Log.pas).
 * Original author: Alex Shovkoplyas, VE3NEA.
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import {
  BUFSIZE,
  DEFAULTRATE,
  Keyer,
  MAX_OUT,
  Modulator,
  MovingAverage,
  NOISEAMP,
  Qsb,
  TWO_PI,
  VolumeControl,
  blocksToSeconds,
  createRng,
  rndGaussLim,
  rndPoisson,
  rndRayleigh,
  rndUShaped
} from './dsp.js'
import { DEFAULT_CALLSIGNS } from './callsigns.js'

export const NEVER = 0x7fffffff
export const FULL_PATIENCE = 5

export const RUN_MODES = {
  SINGLE: 'single',
  PILEUP: 'pileup',
  WPX: 'wpx',
  HST: 'hst'
}

export const MSG = {
  NONE: 'msgNone',
  CQ: 'msgCQ',
  NR: 'msgNR',
  TU: 'msgTU',
  MY_CALL: 'msgMyCall',
  HIS_CALL: 'msgHisCall',
  B4: 'msgB4',
  QM: 'msgQm',
  NIL: 'msgNil',
  GARBAGE: 'msgGarbage',
  R_NR: 'msgR_NR',
  R_NR2: 'msgR_NR2',
  DE_MY_CALL1: 'msgDeMyCall1',
  DE_MY_CALL2: 'msgDeMyCall2',
  DE_MY_CALL_NR1: 'msgDeMyCallNr1',
  DE_MY_CALL_NR2: 'msgDeMyCallNr2',
  NR_QM: 'msgNrQm',
  LONG_CQ: 'msgLongCQ',
  MY_CALL_NR2: 'msgMyCallNr2',
  QRL: 'msgQrl',
  QRL2: 'msgQrl2',
  QSY: 'msgQsy',
  AGN: 'msgAgn'
}

export const OPER_STATE = {
  NEED_PREV_END: 'osNeedPrevEnd',
  NEED_QSO: 'osNeedQso',
  NEED_NR: 'osNeedNr',
  NEED_CALL: 'osNeedCall',
  NEED_CALL_NR: 'osNeedCallNr',
  NEED_END: 'osNeedEnd',
  DONE: 'osDone',
  FAILED: 'osFailed'
}

export const STN_STATE = {
  LISTENING: 'stListening',
  COPYING: 'stCopying',
  PREPARING: 'stPreparingToSend',
  SENDING: 'stSending'
}

export const EVENT = {
  TIMEOUT: 'evTimeout',
  MSG_SENT: 'evMsgSent',
  ME_STARTED: 'evMeStarted',
  ME_FINISHED: 'evMeFinished'
}

/**
 * Port of Log.ExtractPrefix (WPX prefix rules).
 */
export function extractPrefix(rawCall) {
  let call = String(rawCall || '').toUpperCase().trim() + '|'
  call = call
    .replace('/QRP|', '')
    .replace('/MM|', '')
    .replace('/M|', '')
    .replace('/P|', '')
    .replace('|', '')
    .replace(/\/\//g, '/')
  if (call.length < 2) return ''

  let dig = ''
  let res = call
  const slash = call.indexOf('/')
  if (slash === 0) {
    res = call.slice(1)
  } else if (slash === call.length - 1) {
    res = call.slice(0, slash)
  } else if (slash > 0) {
    const s1 = call.slice(0, slash)
    const s2 = call.slice(slash + 1)
    if (s1.length === 1 && /\d/.test(s1)) {
      dig = s1
      res = s2
    } else if (s2.length === 1 && /\d/.test(s2)) {
      dig = s2
      res = s1
    } else {
      res = s1.length <= s2.length ? s1 : s2
    }
  }
  if (res.includes('/')) return ''

  while (res.length > 2 && !/\d/.test(res[res.length - 1])) {
    res = res.slice(0, -1)
  }
  if (!/\d/.test(res[res.length - 1])) {
    res += '0'
  }
  if (dig) {
    res = res.slice(0, -1) + dig
  }
  return res.slice(0, 5)
}

/**
 * Port of Log.CallToScore (HST dot-unit scoring).
 */
export function callToScore(call, keyer = new Keyer()) {
  const s = keyer.encode(call)
  let score = -1
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '.') score += 2
    else if (ch === '-') score += 4
    else if (ch === ' ') score += 2
  }
  return Math.max(0, score)
}

/**
 * Port of TDxOperator.IsMyCall (DxOper.pas): DP callsign matcher with '?' wildcard and Lids.
 */
export function checkCallMatch(sentCall, trueCall, lids = false, rng = Math.random) {
  const c = String(sentCall || '').toUpperCase()
  const c0 = String(trueCall || '').toUpperCase()
  const n = c.length
  const m = c0.length
  const W_X = 2
  const W_Y = 2
  const W_D = 2

  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let x = 1; x <= n; x++) dp[x][0] = dp[x - 1][0] + W_X

  for (let x = 1; x <= n; x++) {
    const cx = c[x - 1]
    for (let y = 1; y <= m; y++) {
      let t = dp[x][y - 1]
      if (x < n && cx !== '?') t += W_Y

      let l = dp[x - 1][y]
      if (cx !== '?') l += W_X

      let d = dp[x - 1][y - 1]
      if (cx !== c0[y - 1] && cx !== '?') d += W_D

      dp[x][y] = Math.min(t, d, l)
    }
  }

  const penalty = dp[n][m]
  let res = penalty === 0 ? 'mcYes' : penalty <= 2 ? 'mcAlmost' : 'mcNo'

  if (!lids && n === 2 && res === 'mcAlmost') res = 'mcNo'
  if (res === 'mcYes' && (n !== m || c.includes('?'))) res = 'mcAlmost'
  if (c.replace(/\?/g, '').length < 2) res = 'mcNo'

  if (lids && n > 3) {
    if (res === 'mcYes' && rng() < 0.01) res = 'mcAlmost'
    else if (res === 'mcAlmost' && rng() < 0.04) res = 'mcYes'
  }
  return res
}

function secondsToBlocksLocal(sec) {
  return Math.round((sec * DEFAULTRATE) / BUFSIZE)
}

export class DxOperator {
  constructor(contest, call) {
    this.contest = contest
    this.call = call
    this.skills = 1 + Math.floor(contest.rng() * 3) // 1..3
    this.patience = FULL_PATIENCE
    this.repeatCnt = 1
    this.state = OPER_STATE.NEED_PREV_END
  }

  getSendDelay() {
    const { rng, config } = this.contest
    if (this.state === OPER_STATE.NEED_PREV_END) return NEVER
    if (config.runMode === RUN_MODES.HST) {
      return Math.max(1, secondsToBlocksLocal(0.05 + (0.5 * rng() * 10) / config.wpm))
    }
    return Math.max(1, secondsToBlocksLocal(0.1 + 0.5 * rng()))
  }

  getWpm() {
    const { rng, config } = this.contest
    if (config.runMode === RUN_MODES.HST) return config.wpm
    return Math.max(12, Math.round(config.wpm * 0.5 * (1 + rng())))
  }

  getNR() {
    return 1 + Math.round(this.contest.rng() * this.contest.getMinute() * this.skills)
  }

  getReplyTimeout() {
    const { rng, config } = this.contest
    const base =
      config.runMode === RUN_MODES.HST
        ? secondsToBlocksLocal(60 / config.wpm)
        : secondsToBlocksLocal(6 - this.skills)
    return Math.max(2, Math.round(rndGaussLim(rng, base, base / 2)))
  }

  decPatience() {
    if (this.state === OPER_STATE.DONE) return
    this.patience -= 1
    if (this.patience < 1) this.state = OPER_STATE.FAILED
  }

  setState(newState) {
    const { rng, config } = this.contest
    this.state = newState
    this.patience = newState === OPER_STATE.NEED_QSO ? Math.max(1, Math.round(rndRayleigh(rng, 4))) : FULL_PATIENCE
    if (
      newState === OPER_STATE.NEED_QSO &&
      config.runMode !== RUN_MODES.SINGLE &&
      config.runMode !== RUN_MODES.HST &&
      rng() < 0.1
    ) {
      this.repeatCnt = 2
    } else {
      this.repeatCnt = 1
    }
  }

  msgReceived(msgSet) {
    const { rng, config, me } = this.contest
    if (msgSet.has(MSG.CQ)) {
      if (this.state === OPER_STATE.NEED_PREV_END) this.setState(OPER_STATE.NEED_QSO)
      else if (this.state === OPER_STATE.NEED_QSO) this.decPatience()
      else if (
        this.state === OPER_STATE.NEED_NR ||
        this.state === OPER_STATE.NEED_CALL ||
        this.state === OPER_STATE.NEED_CALL_NR
      ) {
        this.state = OPER_STATE.FAILED
      } else if (this.state === OPER_STATE.NEED_END) {
        this.state = OPER_STATE.DONE
      }
      return
    }

    if (msgSet.has(MSG.NIL)) {
      if (this.state === OPER_STATE.NEED_PREV_END) this.setState(OPER_STATE.NEED_QSO)
      else if (this.state === OPER_STATE.NEED_QSO) this.decPatience()
      else if (this.state !== OPER_STATE.DONE) this.state = OPER_STATE.FAILED
      return
    }

    if (msgSet.has(MSG.HIS_CALL)) {
      const m = checkCallMatch(me.hisCall, this.call, config.lids, rng)
      if (m === 'mcYes') {
        if (this.state === OPER_STATE.NEED_PREV_END || this.state === OPER_STATE.NEED_QSO) {
          this.setState(OPER_STATE.NEED_NR)
        } else if (this.state === OPER_STATE.NEED_CALL_NR) {
          this.setState(OPER_STATE.NEED_NR)
        } else if (this.state === OPER_STATE.NEED_CALL) {
          this.setState(OPER_STATE.NEED_END)
        }
      } else if (m === 'mcAlmost') {
        if (this.state === OPER_STATE.NEED_PREV_END || this.state === OPER_STATE.NEED_QSO) {
          this.setState(OPER_STATE.NEED_CALL_NR)
        } else if (this.state === OPER_STATE.NEED_NR) {
          this.setState(OPER_STATE.NEED_CALL_NR)
        } else if (this.state === OPER_STATE.NEED_END) {
          this.setState(OPER_STATE.NEED_CALL)
        }
      } else {
        if (this.state === OPER_STATE.NEED_QSO) this.state = OPER_STATE.NEED_PREV_END
        else if (
          this.state === OPER_STATE.NEED_NR ||
          this.state === OPER_STATE.NEED_CALL ||
          this.state === OPER_STATE.NEED_CALL_NR
        ) {
          this.state = OPER_STATE.FAILED
        } else if (this.state === OPER_STATE.NEED_END) {
          this.state = OPER_STATE.DONE
        }
      }
    }

    if (msgSet.has(MSG.B4)) {
      if (this.state === OPER_STATE.NEED_PREV_END || this.state === OPER_STATE.NEED_QSO) {
        this.setState(OPER_STATE.NEED_QSO)
      } else if (this.state === OPER_STATE.NEED_NR || this.state === OPER_STATE.NEED_END) {
        this.state = OPER_STATE.FAILED
      }
    }

    if (msgSet.has(MSG.NR)) {
      if (this.state === OPER_STATE.NEED_QSO) this.state = OPER_STATE.NEED_PREV_END
      else if (this.state === OPER_STATE.NEED_NR) {
        if (rng() < 0.9 || config.runMode === RUN_MODES.HST) this.setState(OPER_STATE.NEED_END)
      } else if (this.state === OPER_STATE.NEED_CALL_NR) {
        if (rng() < 0.9 || config.runMode === RUN_MODES.HST) this.setState(OPER_STATE.NEED_CALL)
      }
    }

    if (msgSet.has(MSG.TU)) {
      if (this.state === OPER_STATE.NEED_PREV_END) this.setState(OPER_STATE.NEED_QSO)
      else if (this.state === OPER_STATE.NEED_END) this.state = OPER_STATE.DONE
    }

    if (!config.lids && msgSet.size === 1 && msgSet.has(MSG.GARBAGE)) {
      this.state = OPER_STATE.NEED_PREV_END
    }

    if (this.state !== OPER_STATE.NEED_PREV_END) {
      this.decPatience()
    }
  }

  getReply() {
    const { rng, config } = this.contest
    switch (this.state) {
      case OPER_STATE.NEED_PREV_END:
      case OPER_STATE.DONE:
      case OPER_STATE.FAILED:
        return MSG.NONE
      case OPER_STATE.NEED_QSO:
        return MSG.MY_CALL
      case OPER_STATE.NEED_NR:
        return this.patience === FULL_PATIENCE - 1 || rng() < 0.3 ? MSG.NR_QM : MSG.AGN
      case OPER_STATE.NEED_CALL:
        if (config.runMode === RUN_MODES.HST || rng() > 0.5) return MSG.DE_MY_CALL_NR1
        if (rng() > 0.25) return MSG.DE_MY_CALL_NR2
        return MSG.MY_CALL_NR2
      case OPER_STATE.NEED_CALL_NR:
        return config.runMode === RUN_MODES.HST || rng() > 0.5 ? MSG.DE_MY_CALL1 : MSG.DE_MY_CALL2
      default:
        // NEED_END
        if (this.patience < FULL_PATIENCE - 1) return MSG.NR
        if (config.runMode === RUN_MODES.HST || rng() < 0.9) return MSG.R_NR
        return MSG.R_NR2
    }
  }
}

class BaseStation {
  constructor(contest) {
    this.contest = contest
    this.bfo = 0
    this.dPhi = 0
    this._pitch = 0
    this.sendPos = 0
    this.timeout = NEVER
    this.nrWithError = false
    this.amplitude = 20000
    this.wpm = contest.config.wpm
    this.envelope = null
    this.state = STN_STATE.LISTENING
    this.nr = 1
    this.rst = 599
    this.myCall = ''
    this.hisCall = ''
    this.msg = new Set()
    this.msgText = ''
    this.dead = false
  }

  setPitch(hz) {
    this._pitch = hz
    this.dPhi = (TWO_PI * hz) / DEFAULTRATE
  }

  nextBfo() {
    const val = this.bfo
    this.bfo += this.dPhi
    if (this.bfo > TWO_PI) this.bfo -= TWO_PI
    else if (this.bfo < -TWO_PI) this.bfo += TWO_PI
    return val
  }

  getBlock() {
    if (!this.envelope) return new Float32Array(BUFSIZE)
    const slice = this.envelope.subarray(this.sendPos, this.sendPos + BUFSIZE)
    const out = new Float32Array(BUFSIZE)
    out.set(slice)
    this.sendPos += BUFSIZE
    if (this.sendPos >= this.envelope.length) {
      this.envelope = null
    }
    return out
  }

  nrAsText() {
    const { rng, config } = this.contest
    let s = `${this.rst}${String(this.nr).padStart(3, '0')}`
    if (this.nrWithError) {
      let idx = s.length - 1
      if (s[idx] < '2' || s[idx] > '7') idx -= 1
      if (idx >= 0 && s[idx] >= '2' && s[idx] <= '7') {
        const d = Number(s[idx]) + (rng() < 0.5 ? -1 : 1)
        s = s.slice(0, idx) + String(d) + s.slice(idx + 1) + `EEEEE ${String(this.nr).padStart(3, '0')}`
      }
      this.nrWithError = false
    }
    s = s.replace(/599/g, '5NN')
    if (config.runMode !== RUN_MODES.HST) {
      s = s.replace(/000/g, 'TTT').replace(/00/g, 'TT')
      const r0 = rng()
      if (r0 < 0.4) s = s.replace(/0/g, 'O')
      else if (r0 < 0.97) s = s.replace(/0/g, 'T')
      if (rng() < 0.97) s = s.replace(/9/g, 'N')
    }
    return s
  }

  sendMsg(msgType) {
    if (!this.envelope) this.msg = new Set()
    if (msgType === MSG.NONE) {
      this.state = STN_STATE.LISTENING
      return
    }
    this.msg.add(msgType)
    const templates = {
      [MSG.CQ]: 'CQ <my> TEST',
      [MSG.NR]: '<#>',
      [MSG.TU]: 'TU',
      [MSG.MY_CALL]: '<my>',
      [MSG.HIS_CALL]: '<his>',
      [MSG.B4]: 'QSO B4',
      [MSG.QM]: '?',
      [MSG.NIL]: 'NIL',
      [MSG.R_NR]: 'R <#>',
      [MSG.R_NR2]: 'R <#> <#>',
      [MSG.DE_MY_CALL1]: 'DE <my>',
      [MSG.DE_MY_CALL2]: 'DE <my> <my>',
      [MSG.DE_MY_CALL_NR1]: 'DE <my> <#>',
      [MSG.DE_MY_CALL_NR2]: 'DE <my> <my> <#>',
      [MSG.MY_CALL_NR2]: '<my> <my> <#>',
      [MSG.NR_QM]: 'NR?',
      [MSG.LONG_CQ]: 'CQ CQ TEST <my> <my> TEST',
      [MSG.QRL]: 'QRL?',
      [MSG.QRL2]: 'QRL?   QRL?',
      [MSG.QSY]: '<his>  QSY QSY',
      [MSG.AGN]: 'AGN'
    }
    if (templates[msgType]) {
      this.sendText(templates[msgType])
    }
  }

  sendText(template) {
    let txt = template
    if (txt.includes('<#>')) {
      txt = txt.replace('<#>', this.nrAsText())
      txt = txt.replace(/<#>/g, () => this.nrAsText())
    }
    txt = txt.replace(/<my>/g, this.myCall).replace(/<his>/g, this.hisCall)
    this.msgText = this.msgText ? `${this.msgText} ${txt}` : txt
    this.sendMorse(this.contest.keyer.encode(this.msgText))
  }

  sendMorse(morse) {
    if (!this.envelope) {
      this.sendPos = 0
      this.bfo = 0
    }
    const env = this.contest.keyer.getEnvelope(morse, this.wpm)
    for (let i = 0; i < env.length; i++) env[i] *= this.amplitude
    this.envelope = env
    this.state = STN_STATE.SENDING
    this.timeout = NEVER
  }

  tick() {
    if (this.state === STN_STATE.SENDING && !this.envelope) {
      this.msgText = ''
      this.state = STN_STATE.LISTENING
      this.processEvent(EVENT.MSG_SENT)
    } else if (this.state !== STN_STATE.SENDING) {
      if (this.timeout > -1 && this.timeout < NEVER) this.timeout -= 1
      if (this.timeout === 0) this.processEvent(EVENT.TIMEOUT)
    }
  }

  processEvent() {}
}

class MyStation extends BaseStation {
  constructor(contest) {
    super(contest)
    this.init()
  }

  init() {
    this.myCall = this.contest.config.myCall
    this.hisCall = ''
    this.nr = 1
    this.rst = 599
    this.wpm = this.contest.config.wpm
    this.amplitude = 300000
    this.envelope = null
    this.msg = new Set()
    this.msgText = ''
    this.state = STN_STATE.LISTENING
    this.pieces = []
  }

  sendMsg(msgType) {
    const wasSending = this.state === STN_STATE.SENDING
    super.sendMsg(msgType)
    if (!wasSending && this.state === STN_STATE.SENDING) {
      this.contest.onMeStartedSending()
    }
  }

  abortSend() {
    if (this.state === STN_STATE.SENDING) {
      this.envelope = null
      this.msgText = ''
      this.msg = new Set()
      this.state = STN_STATE.LISTENING
      this.contest.onMeFinishedSending()
    }
  }

  processEvent(ev) {
    if (ev === EVENT.MSG_SENT) {
      this.contest.onMeFinishedSending()
    }
  }
}

class DxStation extends BaseStation {
  constructor(contest, call) {
    super(contest)
    const { rng, config } = contest
    this.isDx = true
    this.hisCall = config.myCall
    this.myCall = call
    this.oper = new DxOperator(contest, call)
    this.oper.setState(OPER_STATE.NEED_PREV_END)
    this.nrWithError = config.lids && rng() < 0.1
    this.wpm = this.oper.getWpm()
    this.nr = this.oper.getNR()
    this.rst = config.lids && rng() < 0.03 ? 559 + 10 * Math.floor(rng() * 4) : 599

    const bw = config.flutter && rng() < 0.3 ? 3 + rng() * 30 : 0.1 + rng() / 2
    this.qsb = new Qsb(rng, bw)
    this.amplitude = 9000 + 18000 * (1 + rndUShaped(rng))
    this.setPitch(Math.round(rndGaussLim(rng, 0, 300)))
    this.timeout = NEVER
    this.state = STN_STATE.COPYING
  }

  getBlock() {
    const blk = super.getBlock()
    if (this.contest.config.qsb) {
      this.qsb.applyTo(blk)
    }
    return blk
  }

  processEvent(ev) {
    if (this.oper.state === OPER_STATE.DONE) return
    const me = this.contest.me

    if (ev === EVENT.MSG_SENT) {
      this.timeout = me.state === STN_STATE.SENDING ? NEVER : this.oper.getReplyTimeout()
      return
    }

    if (ev === EVENT.TIMEOUT) {
      if (this.state === STN_STATE.LISTENING) {
        this.oper.msgReceived(new Set([MSG.NONE]))
        if (this.oper.state === OPER_STATE.FAILED) {
          this.dead = true
          return
        }
        this.state = STN_STATE.PREPARING
      }
      if (this.state === STN_STATE.PREPARING) {
        for (let i = 0; i < this.oper.repeatCnt; i++) {
          this.sendMsg(this.oper.getReply())
        }
      }
      return
    }

    if (ev === EVENT.ME_FINISHED) {
      if (this.state !== STN_STATE.SENDING) {
        if (this.state === STN_STATE.COPYING) {
          this.oper.msgReceived(me.msg)
        } else {
          if (me.msg.has(MSG.CQ) || me.msg.has(MSG.TU) || me.msg.has(MSG.NIL)) {
            this.oper.msgReceived(me.msg)
          } else {
            this.oper.msgReceived(new Set([MSG.GARBAGE]))
          }
        }
        if (this.oper.state === OPER_STATE.FAILED) {
          this.dead = true
          return
        }
        this.timeout = this.oper.getSendDelay()
        this.state = STN_STATE.PREPARING
      }
      return
    }

    if (ev === EVENT.ME_STARTED) {
      if (this.state !== STN_STATE.SENDING) this.state = STN_STATE.COPYING
      this.timeout = NEVER
    }
  }
}

class QrnStation extends BaseStation {
  constructor(contest) {
    super(contest)
    const { rng } = contest
    const dur = Math.round(secondsToBlocksLocal(rng()) * BUFSIZE)
    const len = Math.max(BUFSIZE, Math.ceil(dur / BUFSIZE) * BUFSIZE)
    const env = new Float32Array(len)
    const amp = 1e5 * Math.pow(10, 2 * rng())
    for (let i = 0; i < len; i++) {
      if (rng() < 0.01) env[i] = (rng() - 0.5) * amp
    }
    this.envelope = env
    this.state = STN_STATE.SENDING
  }

  processEvent(ev) {
    if (ev === EVENT.MSG_SENT) this.dead = true
  }
}

class QrmStation extends BaseStation {
  constructor(contest, call) {
    super(contest)
    const { rng } = contest
    this.patience = 1 + Math.floor(rng() * 5)
    this.myCall = call
    this.hisCall = contest.config.myCall
    this.amplitude = 5000 + 25000 * rng()
    this.setPitch(Math.round(rndGaussLim(rng, 0, 300)))
    this.wpm = 30 + Math.floor(rng() * 20)
    const r = rng()
    if (r < 0.2) this.sendMsg(MSG.QRL)
    else if (r < 0.4) this.sendMsg(MSG.QRL2)
    else this.sendMsg(MSG.LONG_CQ)
  }

  processEvent(ev) {
    if (ev === EVENT.MSG_SENT) {
      this.patience -= 1
      if (this.patience === 0) this.dead = true
      else this.timeout = Math.round(secondsToBlocksLocal(rndGaussLim(this.contest.rng, 4, 2)))
    } else if (ev === EVENT.TIMEOUT) {
      this.sendMsg(MSG.LONG_CQ)
    }
  }
}

export class ContestEngine {
  constructor(options = {}) {
    this.rng = createRng(options.seed ?? null)
    this.callsigns = options.callsigns && options.callsigns.length > 0 ? [...options.callsigns] : [...DEFAULT_CALLSIGNS]
    this.config = {
      myCall: (options.myCall || 'EA1ABC').toUpperCase(),
      wpm: options.wpm ?? 25,
      pitch: options.pitch ?? 600,
      bandwidth: options.bandwidth ?? 500,
      rit: options.rit ?? 0,
      activity: options.activity ?? 3,
      durationMin: options.durationMin ?? 10,
      runMode: options.runMode ?? RUN_MODES.PILEUP,
      qsk: options.qsk ?? false,
      qrn: options.qrn ?? false,
      qrm: options.qrm ?? false,
      qsb: options.qsb ?? false,
      flutter: options.flutter ?? false,
      lids: options.lids ?? false,
      monVolume: options.monVolume ?? 0.75
    }

    this.keyer = new Keyer(DEFAULTRATE, BUFSIZE)
    this.filt = new MovingAverage(31, 3, BUFSIZE, 0)
    this.filt2 = new MovingAverage(31, 3, BUFSIZE, 0)
    this.filt.setBandwidth(this.config.bandwidth)
    this.filt2.setBandwidth(this.config.bandwidth)

    this.modul = new Modulator(DEFAULTRATE, this.config.pitch)
    this.agc = new VolumeControl()

    this.me = new MyStation(this)
    this.stations = []
    this.qsoList = []
    this.blockNumber = 0
    this.ritPhase = 0
    this.running = false
    this.finished = false
    this.lastPeak = 0
  }

  updateConfig(partial) {
    Object.assign(this.config, partial)
    if (partial.myCall !== undefined) {
      this.config.myCall = String(partial.myCall || 'EA1ABC').toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12) || 'EA1ABC'
      this.me.myCall = this.config.myCall
    }
    if (partial.wpm !== undefined) {
      this.config.wpm = Math.max(10, Math.min(60, Number(partial.wpm)))
      this.me.wpm = this.config.wpm
    }
    if (partial.pitch !== undefined) {
      this.config.pitch = Math.max(300, Math.min(900, Number(partial.pitch)))
      this.modul.setCarrierFreq(this.config.pitch)
    }
    if (partial.bandwidth !== undefined) {
      this.config.bandwidth = Math.max(100, Math.min(600, Number(partial.bandwidth)))
      this.filt.setBandwidth(this.config.bandwidth)
      this.filt2.setBandwidth(this.config.bandwidth)
    }
    if (partial.rit !== undefined) {
      this.config.rit = Math.max(-500, Math.min(500, Number(partial.rit)))
    }
  }

  setCallsigns(list) {
    if (Array.isArray(list) && list.length > 0) {
      this.callsigns = [...list]
    }
  }

  start() {
    this.me.init()
    this.stations = []
    this.qsoList = []
    this.blockNumber = 0
    this.ritPhase = 0
    this.filt.reset()
    this.filt2.reset()
    this.agc.reset()
    this.running = true
    this.finished = false
  }

  stop() {
    this.running = false
    this.me.abortSend()
  }

  pickCall() {
    return this.callsigns[Math.floor(this.rng() * this.callsigns.length)]
  }

  addCaller() {
    const stn = new DxStation(this, this.pickCall())
    this.stations.push(stn)
    return stn
  }

  addQrn() {
    const stn = new QrnStation(this)
    this.stations.push(stn)
    return stn
  }

  addQrm() {
    const stn = new QrmStation(this, this.pickCall())
    this.stations.push(stn)
    return stn
  }

  dxCount() {
    let cnt = 0
    for (let i = 0; i < this.stations.length; i++) {
      const s = this.stations[i]
      if (s.isDx && !s.dead && s.oper.state !== OPER_STATE.DONE) cnt += 1
    }
    return cnt
  }

  getMinute() {
    return blocksToSeconds(this.blockNumber) / 60
  }

  getElapsedSeconds() {
    return blocksToSeconds(this.blockNumber)
  }

  onMeStartedSending() {
    for (let i = this.stations.length - 1; i >= 0; i--) {
      this.stations[i].processEvent(EVENT.ME_STARTED)
    }
  }

  onMeFinishedSending() {
    const { runMode, activity } = this.config
    if (runMode !== RUN_MODES.SINGLE && runMode !== RUN_MODES.HST) {
      const hasCq = this.me.msg.has(MSG.CQ)
      const hasTuMy = this.qsoList.length > 0 && this.me.msg.has(MSG.TU) && this.me.msg.has(MSG.MY_CALL)
      if (hasCq || hasTuMy) {
        const n = rndPoisson(this.rng, activity / 2)
        for (let i = 0; i < n; i++) this.addCaller()
      }
    }
    for (let i = this.stations.length - 1; i >= 0; i--) {
      this.stations[i].processEvent(EVENT.ME_FINISHED)
    }
  }

  sendOperatorKey(key, hisCall = '') {
    if (!this.running) return
    if (hisCall) this.me.hisCall = hisCall.toUpperCase().trim()
    const map = {
      F1: [MSG.CQ],
      F2: [MSG.NR],
      F3: [MSG.TU],
      F4: [MSG.MY_CALL],
      F5: [MSG.HIS_CALL],
      F6: [MSG.B4],
      F7: [MSG.QM],
      F8: [MSG.AGN],
      EXCH: [MSG.HIS_CALL, MSG.NR],
      TU_CQ: [MSG.TU, MSG.MY_CALL]
    }
    const seq = map[key]
    if (!seq) return
    for (const m of seq) {
      this.me.sendMsg(m)
    }
  }

  abortTx() {
    this.me.abortSend()
  }

  _checkQsoErr(qso) {
    if (!qso.trueCall) qso.err = 'NIL'
    else if (qso.dupe) qso.err = 'DUP'
    else if (qso.trueRst !== qso.rst) qso.err = 'RST'
    else if (qso.trueNr !== qso.nr) qso.err = 'NR'
    else qso.err = 'OK'
  }

  saveQso(rawCall, rawRst, rawNr) {
    const call = String(rawCall || '').toUpperCase().replace(/\?/g, '').trim()
    const rst = parseInt(String(rawRst || '599'), 10)
    const nr = parseInt(String(rawNr || ''), 10)
    if (call.length < 3 || Number.isNaN(rst) || String(rst).length !== 3 || Number.isNaN(nr)) {
      return null
    }

    const dupe = this.qsoList.some((q) => q.call === call && q.err === 'OK')
    const pfx =
      this.config.runMode === RUN_MODES.HST
        ? String(callToScore(call, this.keyer))
        : extractPrefix(call)

    const qso = {
      id: this.qsoList.length + 1,
      timeSec: this.getElapsedSeconds(),
      call,
      rst,
      nr,
      sentRst: this.me.rst,
      sentNr: this.me.nr,
      pfx,
      dupe,
      trueCall: '',
      trueRst: 0,
      trueNr: 0,
      err: 'NIL'
    }

    for (let i = this.stations.length - 1; i >= 0; i--) {
      const s = this.stations[i]
      if (s.isDx && !s.dead && s.oper.state === OPER_STATE.DONE && s.myCall === call) {
        qso.trueCall = s.myCall
        qso.trueRst = s.rst
        qso.trueNr = s.nr
        s.dead = true
        break
      }
    }

    this._checkQsoErr(qso)
    this.qsoList.push(qso)
    this.me.nr += 1
    return qso
  }

  _swapFilters() {
    const tmp = this.filt
    this.filt = this.filt2
    this.filt2 = tmp
    this.filt2.reset()
  }

  /**
   * Generate one 512-sample audio block at 11025 Hz, normalized to [-1, 1].
   */
  getAudioBlock() {
    if (!this.running) {
      this.lastPeak = 0
      return new Float32Array(BUFSIZE)
    }

    this.blockNumber += 1
    if (this.blockNumber < 6) {
      return new Float32Array(BUFSIZE)
    }

    const re = new Float32Array(BUFSIZE)
    const im = new Float32Array(BUFSIZE)
    const rng = this.rng

    // Complex band noise
    for (let i = 0; i < BUFSIZE; i++) {
      re[i] = 3 * NOISEAMP * (rng() - 0.5)
      im[i] = 3 * NOISEAMP * (rng() - 0.5)
    }

    // QRN
    if (this.config.qrn) {
      for (let i = 0; i < BUFSIZE; i++) {
        if (rng() < 0.01) re[i] = 60 * NOISEAMP * (rng() - 0.5)
      }
      if (rng() < 0.01) this.addQrn()
    }

    // QRM
    if (this.config.qrm && rng() < 0.0002) {
      this.addQrm()
    }

    // Mix active stations with RIT
    const dRit = (TWO_PI * this.config.rit) / DEFAULTRATE
    for (let s = 0; s < this.stations.length; s++) {
      const stn = this.stations[s]
      if (!stn.dead && stn.state === STN_STATE.SENDING) {
        const blk = stn.getBlock()
        for (let i = 0; i < BUFSIZE; i++) {
          const bfo = stn.nextBfo() - this.ritPhase - i * dRit
          re[i] += blk[i] * Math.cos(bfo)
          im[i] -= blk[i] * Math.sin(bfo)
        }
      }
    }

    // Advance RIT phase
    this.ritPhase += BUFSIZE * dRit
    while (this.ritPhase > TWO_PI) this.ritPhase -= TWO_PI
    while (this.ritPhase < -TWO_PI) this.ritPhase += TWO_PI

    // Mix operator sidetone (with optional QSK ducking)
    if (this.me.state === STN_STATE.SENDING) {
      const blk = this.me.getBlock()
      const smg = Math.pow(10, (this.config.monVolume - 0.75) * 4)
      let rfg = 1.0
      for (let i = 0; i < BUFSIZE; i++) {
        if (this.config.qsk) {
          const target = 1 - blk[i] / this.me.amplitude
          rfg = rfg > target ? target : rfg * 0.997 + 0.003
          re[i] = smg * blk[i] + rfg * re[i]
          im[i] = smg * blk[i] + rfg * im[i]
        } else {
          re[i] = smg * blk[i]
          im[i] = smg * blk[i]
        }
      }
    }

    // CW selectivity LPF (dual filter swap every 10 blocks)
    this.filt2.filterReIm(re, im)
    const filtered = this.filt.filterReIm(re, im)
    if (this.blockNumber % 10 === 0) {
      this._swapFilters()
    }

    // Modulate to audio pitch + AGC
    const audio = this.modul.modulate(filtered.re, filtered.im)
    const agcOut = this.agc.process(audio)

    // Normalize to [-1, 1] for Web Audio
    let peak = 0
    const normScale = 1 / 32768
    for (let i = 0; i < BUFSIZE; i++) {
      const v = Math.max(-1, Math.min(1, agcOut[i] * normScale))
      agcOut[i] = v
      const av = Math.abs(v)
      if (av > peak) peak = av
    }
    this.lastPeak = peak

    // Tick state machines
    this.me.tick()
    for (let i = this.stations.length - 1; i >= 0; i--) {
      this.stations[i].tick()
    }

    // Reconcile DX station that just finished with last logged QSO
    if (this.qsoList.length > 0) {
      const lastQso = this.qsoList[this.qsoList.length - 1]
      for (let i = this.stations.length - 1; i >= 0; i--) {
        const s = this.stations[i]
        if (s.isDx && !s.dead && s.oper.state === OPER_STATE.DONE && s.myCall === lastQso.call) {
          lastQso.trueCall = s.myCall
          lastQso.trueRst = s.rst
          lastQso.trueNr = s.nr
          this._checkQsoErr(lastQso)
          s.dead = true
        }
      }
    }

    // Prune dead stations
    this.stations = this.stations.filter((s) => !s.dead)

    // Auto-spawn in Single Calls and HST modes
    const dx = this.dxCount()
    if (this.config.runMode === RUN_MODES.SINGLE && dx === 0) {
      this.me.msg = new Set([MSG.CQ])
      this.addCaller().processEvent(EVENT.ME_FINISHED)
    } else if (this.config.runMode === RUN_MODES.HST && dx < this.config.activity) {
      this.me.msg = new Set([MSG.CQ])
      for (let i = dx; i < this.config.activity; i++) {
        this.addCaller().processEvent(EVENT.ME_FINISHED)
      }
    }

    // Check contest duration
    if (
      (this.config.runMode === RUN_MODES.WPX || this.config.runMode === RUN_MODES.HST) &&
      this.getElapsedSeconds() >= this.config.durationMin * 60
    ) {
      this.running = false
      this.finished = true
    }

    return agcOut
  }

  getStats() {
    const isHst = this.config.runMode === RUN_MODES.HST
    let rawPts = 0
    let verPts = 0
    const rawPfx = new Set()
    const verPfx = new Set()

    for (const q of this.qsoList) {
      if (isHst) {
        const cs = callToScore(q.call, this.keyer)
        rawPts += cs
        if (q.err === 'OK') verPts += cs
      } else {
        rawPts += 1
        if (q.pfx) rawPfx.add(q.pfx)
        if (q.err === 'OK') {
          verPts += 1
          if (q.pfx) verPfx.add(q.pfx)
        }
      }
    }

    // 5-minute rolling rate (QSOs/hr)
    const tSec = this.getElapsedSeconds()
    let rate = 0
    if (tSec > 0) {
      const windowSec = Math.min(300, tSec)
      let cnt = 0
      for (let i = this.qsoList.length - 1; i >= 0; i--) {
        if (this.qsoList[i].timeSec >= tSec - windowSec) cnt += 1
        else break
      }
      rate = Math.round((cnt / windowSec) * 3600)
    }

    return {
      elapsedSec: tSec,
      pileupCount: this.dxCount(),
      rate,
      isHst,
      rawQso: this.qsoList.length,
      rawMult: isHst ? null : rawPfx.size,
      rawScore: isHst ? rawPts : rawPts * rawPfx.size,
      verQso: this.qsoList.filter((q) => q.err === 'OK').length,
      verMult: isHst ? null : verPfx.size,
      verScore: isHst ? verPts : verPts * verPfx.size,
      txActive: this.me.state === STN_STATE.SENDING,
      txText: this.me.msgText,
      nextNr: this.me.nr,
      peak: this.lastPeak,
      running: this.running,
      finished: this.finished
    }
  }
}
