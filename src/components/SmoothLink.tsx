import { Link, useNavigate, type LinkProps } from 'react-router-dom'
import { smoothly } from './smooth'

export default function SmoothLink({ to, ...rest }: Pick<LinkProps, 'to' | 'className' | 'aria-label' | 'children'>) {
  const navigate = useNavigate()
  return <Link {...rest} to={to} onClick={event => {
    // A new tab or window is for the browser to open.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    smoothly(() => navigate(to))
  }} />
}
