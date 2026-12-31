import Brand from '../../components/Brand'

/** Quiet shapes where the page will be, so it fills in instead of being replaced. */
export function LoadingShapes() {
  return <div className="loading-shapes"><span className="sr-only" role="status">Loading your workspace</span>
    <div aria-hidden="true"><i className="is-title" /><i className="is-lead" /><i /><i /><i /><i /></div></div>
}

export default function WorkspaceLoading() {
  return <main className="workspace-app" aria-busy="true">
    <aside className="workspace-app__sidebar"><div className="workspace-app__brand"><Brand placement="site" /></div></aside>
    <div className="workspace-app__main">
      <header className="workspace-app__topbar"><div className="workspace-app__mobile-brand"><Brand placement="site" /></div></header>
      <h1 className="sr-only">Your workspace</h1>
      <div className="workspace-app__content"><LoadingShapes /></div>
    </div>
  </main>
}
