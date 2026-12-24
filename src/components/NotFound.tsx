import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { appConfig } from '../config'
import Brand from './Brand'
import './NotFound.css'

const FOUR = ['...##', '..#.#', '.#..#', '#...#', '#####', '....#', '....#']
const ZERO = ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.']
const GLYPHS = [FOUR, ZERO, FOUR]
const COLUMNS = 27, ROWS = 13
const DOTS = Array.from({ length: COLUMNS * ROWS }, (_, index) => {
  const x = index % COLUMNS, y = Math.floor(index / COLUMNS)
  const glyph = Math.floor((x - 4) / 7), column = (x - 4) % 7
  return { x, y, lit: x >= 4 && y >= 3 && GLYPHS[glyph]?.[y - 3]?.[column] === '#', zero: glyph === 1 }
})

/** One page for both sites: it says what happened and offers the ways out that exist there. */
export default function NotFound() {
  useEffect(() => { document.title = 'Page not found | Veycord Sentinel' }, [])
  return <main className="lost">
    <header><Brand /></header>
    <div className="lost__body">
      <svg className="lost__dots" viewBox={`0 0 ${COLUMNS} ${ROWS}`} aria-hidden="true">
        {DOTS.map(({ x, y, lit, zero }) => <circle key={`${x}-${y}`} cx={x + .5} cy={y + .5} r={lit ? .3 : .13} className={lit ? zero ? 'is-zero' : 'is-lit' : undefined} />)}
      </svg>
      <h1>That page isn’t here.</h1>
      <p>The address may have a typing mistake, or the page may have moved.</p>
      {appConfig.publicDemo
        ? <nav aria-label="Where to go next"><Link className="lost__main" to="/">Go to the home page</Link><Link to="/docs">Documentation</Link><Link to="/blog">Field notes</Link><Link to="/get-started">Get started</Link></nav>
        : <nav aria-label="Where to go next"><Link className="lost__main" to="/workspace">Open your workspace</Link><Link to="/account">Sign in</Link><a href="https://veycordsentinel.com/docs">Documentation</a></nav>}
    </div>
  </main>
}
