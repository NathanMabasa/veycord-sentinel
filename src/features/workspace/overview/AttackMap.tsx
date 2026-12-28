import { useState } from 'react'
import { Globe2 } from 'lucide-react'
import type { AttackOrigins } from '../../../../server/attack-origins'
import { COUNTRY_CENTROIDS, LAND_RUNS, MAP_GRID } from './world-map-data'

const CELL = 8
const WIDTH = MAP_GRID.columns * CELL
const HEIGHT = MAP_GRID.rows * CELL

const LAND_PATH = LAND_RUNS.map((row, rowIndex) => {
  const y = rowIndex * CELL + CELL / 2
  let column = 0
  let land = false
  let path = ''
  for (const run of row.split(',').map(Number)) {
    if (land) for (let offset = 0; offset < run; offset++) path += `M${(column + offset) * CELL + CELL / 2},${y}h0`
    column += run
    land = !land
  }
  return path
}).join('')

function project(longitude: number, latitude: number) {
  const x = ((longitude + 180) / 360) * WIDTH
  const y = ((MAP_GRID.north - latitude) / (MAP_GRID.north - MAP_GRID.south)) * HEIGHT
  return { x, y: Math.min(HEIGHT, Math.max(0, y)) }
}

let regionNames: Intl.DisplayNames | null = null
try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }) } catch { regionNames = null }
export function countryName(code: string) {
  try { return regionNames?.of(code) ?? COUNTRY_CENTROIDS[code]?.[2] ?? code } catch { return COUNTRY_CENTROIDS[code]?.[2] ?? code }
}

const total = (row: { sourceEvents: number; signInFailures: number }) => row.sourceEvents + row.signInFailures

export default function AttackMap({ origins, error }: { origins: AttackOrigins | null; error: boolean }) {
  const scopeText = origins?.signInScope === 'workspace'
      ? 'Refused sign-ins to accounts in this workspace and suspicious events from your apps.'
      : 'Suspicious events from your apps.'
  const countries = origins?.countries ?? []
  const peak = Math.max(1, ...countries.map(total))
  const allAttempts = countries.reduce((sum, row) => sum + total(row), 0) + (origins ? total(origins.other) + total(origins.unknown) : 0)
  const plotted = countries.filter(row => COUNTRY_CENTROIDS[row.country])
  const [hovered, setHovered] = useState<string | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)
  const active = hovered ?? pinned
  const activeRow = countries.find(row => row.country === active) ?? null
  const activePoint = activeRow && COUNTRY_CENTROIDS[activeRow.country] ? project(COUNTRY_CENTROIDS[activeRow.country][0], COUNTRY_CENTROIDS[activeRow.country][1]) : null

  return <section className="overview-card overview-map" data-entrance="panel" aria-labelledby="overview-map-title">
    <header className="overview-card__head">
      <h2 id="overview-map-title">Attack origins</h2>
      <span className="overview-meta" title={scopeText}>{allAttempts.toLocaleString()} {allAttempts === 1 ? 'attempt' : 'attempts'} in {origins?.windowDays ?? 7} days</span>
    </header>
    {error ? <p className="overview-empty" role="status">Attempt locations could not be loaded. Refresh the workspace to try again.</p> : !origins ? <p className="overview-empty" role="status">Loading attempt locations…</p> : <>
      <div className="overview-map__layout">
        <figure className="overview-map__figure">
          <div className="overview-map__canvas">
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-labelledby="overview-map-svg-title overview-map-svg-desc" preserveAspectRatio="xMidYMid meet">
            <title id="overview-map-svg-title">World map of attempt origins</title>
            <desc id="overview-map-svg-desc">{plotted.length ? `Circles mark ${plotted.length} ${plotted.length === 1 ? 'country' : 'countries'}; larger circles mean more attempts. The list beside the map gives exact counts.` : 'No country has enough attempts to show on the map.'}</desc>
            <path d={LAND_PATH} className="overview-map__land" />
            {plotted.map(row => {
              const [longitude, latitude] = COUNTRY_CENTROIDS[row.country]
              const { x, y } = project(longitude, latitude)
              const radius = 6 + Math.sqrt(total(row) / peak) * 16
              const state = active ? (active === row.country ? ' is-active' : ' is-dimmed') : ''
              return <g key={row.country} data-entrance="point" className={`overview-map__marker${state}`} onPointerEnter={() => setHovered(row.country)} onPointerLeave={() => setHovered(null)} onClick={() => setPinned(current => current === row.country ? null : row.country)}>
                <circle cx={x} cy={y} r={radius * 1.8} className={`overview-map__halo ${row.signInFailures >= row.sourceEvents ? 'is-sign-in' : 'is-source'}`} />
                <circle cx={x} cy={y} r={radius} className={row.signInFailures >= row.sourceEvents ? 'overview-map__point is-sign-in' : 'overview-map__point is-source'}>
                  <title>{`${countryName(row.country)}: ${row.signInFailures.toLocaleString()} refused sign-ins, ${row.sourceEvents.toLocaleString()} source attack events`}</title>
                </circle>
              </g>
            })}
          </svg>
          {activeRow && activePoint && <div className={`overview-map__label${activePoint.x > WIDTH * 0.7 ? ' is-left' : ''}`} style={{ left: `${(activePoint.x / WIDTH) * 100}%`, top: `${(activePoint.y / HEIGHT) * 100}%` }} aria-hidden="true">
            <strong>{countryName(activeRow.country)}</strong>
            <span><i className="is-sign-in" />{activeRow.signInFailures.toLocaleString()} refused sign-ins</span>
            <span><i className="is-source" />{activeRow.sourceEvents.toLocaleString()} source attack events</span>
          </div>}
          {countries[0] && <p className="overview-map__lead"><span>Most attempts</span><strong>{countryName(countries[0].country)}</strong><small>{total(countries[0]).toLocaleString()} of {allAttempts.toLocaleString()}</small></p>}
          <ul className="overview-legend overview-map__legend" aria-label="Map legend">
            <li><span className="is-sign-in" aria-hidden="true" />Refused sign-ins to Veycord</li>
            <li><span className="is-source" aria-hidden="true" />Suspicious events from your apps</li>
          </ul>
          </div>
          <figcaption>Approximate network location, not a person's. VPNs and cloud hosts can hide the real origin. {origins?.lookupConfigured && <>IP geolocation by <a href="https://db-ip.com" target="_blank" rel="noreferrer">DB-IP</a>.</>}</figcaption>
        </figure>
        <div className="overview-map__list">
          {countries.length ? <><h3 className="sr-only">Top countries</h3><ol aria-label="Countries with the most attempts">
            {countries.slice(0, 5).map((row, index) => <li key={row.country}>
              <button type="button" className={`overview-map__row${active === row.country ? ' is-active' : ''}`} onPointerEnter={() => setHovered(row.country)} onPointerLeave={() => setHovered(null)} onFocus={() => setHovered(row.country)} onBlur={() => setHovered(null)} onClick={() => setPinned(current => current === row.country ? null : row.country)}>
              <div className="overview-map__row-label"><span><b>{index + 1}</b>{countryName(row.country)}</span><strong>{total(row).toLocaleString()}</strong></div>
              <div className="overview-map__bar" aria-hidden="true">
                <span className="is-sign-in" data-entrance="grow" style={{ width: `${(row.signInFailures / peak) * 100}%` }} />
                <span className="is-source" data-entrance="grow" style={{ width: `${(row.sourceEvents / peak) * 100}%` }} />
              </div>
              <small>{row.signInFailures.toLocaleString()} refused {row.signInFailures === 1 ? 'sign-in' : 'sign-ins'}, {row.sourceEvents.toLocaleString()} source {row.sourceEvents === 1 ? 'event' : 'events'}</small>
              </button>
            </li>)}
          </ol></> : <div className="overview-map__quiet"><Globe2 size={20} aria-hidden="true" /><p><strong>Nothing to place on the map yet.</strong><span>{origins.lookupConfigured ? 'Only events that include an internet address can be placed. The starter code leaves addresses out for privacy.' : 'Country lookup is switched off on this installation, so attempts count as unknown.'}</span></p></div>}
          {(countries.length > 5 || total(origins.other) > 0 || total(origins.unknown) > 0) && <p className="overview-map__note">
            {countries.length > 5 && <>{(countries.length - 5).toLocaleString()} more {countries.length - 5 === 1 ? 'country is' : 'countries are'} in the table below. </>}
            {total(origins.other) > 0 && (origins.other.countries > 0
              ? <>{total(origins.other).toLocaleString()} more from {origins.other.countries} {origins.other.countries === 1 ? 'country' : 'countries'} with fewer attempts each. </>
              : <>{total(origins.other).toLocaleString()} more in counts too small to show. </>)}
            {total(origins.unknown) > 0 && <>{total(origins.unknown).toLocaleString()} with an unknown location.</>}
          </p>}
        </div>
      </div>
      {countries.length > 0 && <details className="overview-details"><summary>All countries as a table</summary>
        <div className="overview-table-wrap"><table className="overview-table">
          <caption>Attempts by country, last {origins.windowDays} days</caption>
          <thead><tr><th scope="col">Country</th><th scope="col">Refused sign-ins</th><th scope="col">Source attack events</th></tr></thead>
          <tbody>{countries.map(row => <tr key={row.country}><th scope="row">{countryName(row.country)}</th><td>{row.signInFailures.toLocaleString()}</td><td>{row.sourceEvents.toLocaleString()}</td></tr>)}</tbody>
        </table></div>
      </details>}
    </>}
  </section>
}
