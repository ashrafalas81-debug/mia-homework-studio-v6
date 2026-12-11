export function Steps({ titles, current }: { titles: string[]; current: number }) {
  return <ol className="guided-steps" aria-label="خطوات الأداة">{titles.map((title, i) =>
    <li key={title} aria-current={i === current ? 'step' : undefined}><b>{i + 1}</b>{title}</li>
  )}</ol>;
}
