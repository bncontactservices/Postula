export function ComingSoon({
  title,
  sprint,
  children,
}: {
  title: string;
  sprint: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <header className="page-header">
        <h1>{title}</h1>
      </header>
      <section className="card">
        <span className="badge">Arrive au sprint {sprint}</span>
        <div className="muted">{children}</div>
      </section>
    </>
  );
}
