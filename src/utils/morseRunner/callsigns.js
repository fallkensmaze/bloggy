/*
 * Curated open international callsign list for Morse Runner web simulator,
 * plus parser for user-provided .txt or MASTER.DTA files.
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

export const DEFAULT_CALLSIGNS = [
  // Spain / Portugal / Western Europe
  'EA1AB', 'EA1XT', 'EA2CW', 'EA3KU', 'EA4KD', 'EA4OR', 'EA5DF', 'EA6NB', 'EA7AAW', 'EA8RM', 'EB5A', 'EC2DX', 'EF5T', 'ED1R',
  'CT1BQH', 'CT2IWW', 'CR6K', 'CS2C',
  'F5IN', 'F5VIH', 'F6HKA', 'F8DFP', 'TM6M', 'TM0R',
  'G3LET', 'G3WPH', 'G4BUO', 'G4IIY', 'G0ORH', 'M0DXR', 'M6T', 'GM3WOJ', 'GW4BLE', 'GI4SJQ', 'EI7M', 'EI5KF',
  'ON4UN', 'ON5JT', 'ON6NL', 'OT6M', 'PA0O', 'PA3AAV', 'PA4O', 'PB7Z', 'PC3T', 'LX1NO',
  // Central / Northern Europe
  'DL1NKS', 'DL2CC', 'DL3DTH', 'DL4CF', 'DL5AXX', 'DL6KVA', 'DL8LAS', 'DJ5MW', 'DK9PY', 'DM5EE', 'DF9LJ', 'DA0T',
  'HB9CVQ', 'HB9FBP', 'HB9IAB', 'OE2S', 'OE3K', 'OE5TXF',
  'I2WIJ', 'I4AVG', 'IK2QEI', 'IK3QAR', 'IK4DCX', 'IO4T', 'IR2C', 'IZ3SQW', 'IT9GSF', 'IS0AFM',
  'OK1RR', 'OK2MBP', 'OK7K', 'OL5Y', 'OM2VL', 'OM7M', 'OM8LA',
  'SP1NY', 'SP2LNW', 'SP4Z', 'SP5ELA', 'SP9LJD', 'SN7Q', 'SO4R',
  'HA1AG', 'HA3NU', 'HA8JV', 'HG7T', '9A1AA', '9A3B', 'S50A', 'S51DX', 'S57AL', 'S59ABC',
  'YO3APJ', 'YO9HP', 'YR8D', 'LZ1ND', 'LZ2PL', 'LZ9W', 'YU1UN', 'YT1A', 'YT4W', 'E77DX', 'Z35T', 'SV1ENG', 'SV2JAO',
  'OH1F', 'OH2BH', 'OH6MW', 'OH8X', 'SM2M', 'SM5IMO', 'SM6E', 'SC7DX', 'LA2AB', 'LA8OM', 'LN8W', 'OZ1LO', 'OZ7YL',
  'LY2IJ', 'LY5W', 'LY9Y', 'YL2SM', 'YL3FT', 'ES5RR', 'ES9C',
  // Eastern Europe
  'UA1AFT', 'UA3QAM', 'UA4W', 'UA6CC', 'RA3AN', 'RL3A', 'RN3F', 'RT4F', 'RU1A', 'RW1F', 'UA9BA', 'RA9P', 'RT0C',
  'UR7GO', 'UT4LW', 'UX1AA', 'UY5VA', 'EW8DX', 'EU1A', 'ER4A',
  // North America
  'K1AR', 'K1GQ', 'K1LZ', 'K1TO', 'W1KM', 'W1WEF', 'AA1K', 'N1UR',
  'K2LE', 'N2NT', 'W2RE', 'K3LR', 'N3RS', 'W3LPL', 'AA3B', 'K3WW',
  'K4AB', 'K4BAI', 'N4AF', 'N4RV', 'W4OC', 'K5GN', 'K5TR', 'N5AW', 'W5WMU',
  'K6LL', 'K6XX', 'N6RO', 'W6YX', 'K7RL', 'N7AT', 'W7RN',
  'K8AZ', 'W8FJ', 'K9CT', 'W9RE', 'N9RV', 'K0RF', 'N0NI', 'W0AIH',
  'VE3EJ', 'VE3NEA', 'VE3DZ', 'VE2IM', 'VE7CC', 'VA2WA', 'VA3DF', 'VY2ZM', 'VO1MP', 'XE2X', 'ZF2MJ', 'KP2M', 'NP4Z',
  // South America
  'PY1NX', 'PY2NY', 'PY2SEX', 'PY5EG', 'PR2B', 'LU1DZ', 'LU5FF', 'LT1F', 'CX2DK', 'CE2AWW', 'CE3CT', 'HK1T', 'HC2AO', 'OA4SS', 'YV1KK',
  // Asia / Oceania / Africa
  'JA1BJI', 'JA1BPA', 'JA3YBK', 'JA7NVF', 'JH1NBN', 'JH4UYB', 'JI1RXQ', 'JJ0JML', 'JR1GSE', 'JS3CTQ',
  'HL2WA', 'DS4EOI', 'BV1EK', 'BA4TB', 'BD4TS', 'BY1WXD', 'VR2CO', 'HS0ZIA', '9M2CNC', 'YB1AR', 'DU1IST',
  'VU2PTT', 'VU2CPL', '4X1VF', '4Z5LY', '5B4AIF', 'P33W', 'A61QQ', 'A71EM', 'HZ1TT', 'UN9L', 'EX8M', 'JT1CO',
  'VK2IA', 'VK2GR', 'VK3IO', 'VK4NM', 'VK6LW', 'ZL1TM', 'ZL2AGY', 'ZL3IO', 'ZM1A', 'KH6LC', 'NH2T',
  'ZS1EL', 'ZS2NF', 'ZS6EZ', 'CN2AA', 'CN8KD', 'EA9LZ', '5H3EE', 'V51YJ', 'D4C', '3V8SS'
]

const CALL_RE = /^[A-Z0-9]{1,3}[0-9][A-Z0-9]{1,4}(\/[A-Z0-9]{1,4})?$/

/**
 * Parse a plain text callsign list (one per line) or binary MASTER.DTA (null-terminated ASCII strings).
 */
export function parseCallsignFile(bufferOrText) {
  let rawText = ''
  if (typeof bufferOrText === 'string') {
    rawText = bufferOrText
  } else {
    const bytes = new Uint8Array(bufferOrText)
    const decoder = new TextDecoder('ascii', { fatal: false })
    rawText = decoder.decode(bytes).replace(/\0+/g, '\n')
  }

  const seen = new Set()
  const out = []
  const tokens = rawText.toUpperCase().split(/[\s,;]+/)
  for (const tok of tokens) {
    if (tok.length >= 3 && tok.length <= 12 && CALL_RE.test(tok) && !seen.has(tok)) {
      seen.add(tok)
      out.push(tok)
    }
  }
  return out
}
