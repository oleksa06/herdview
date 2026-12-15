export default function Browser() {
  return (
    <section className="brow">
      <div className="btabs">
        <div className="btab on">Новая вкладка</div>
        <div className="btab add">+</div>
      </div>
      <div className="addr">
        <span className="nav">‹ ›</span>
        <input className="url" placeholder="адрес или поиск" disabled />
      </div>
      <div className="page">встроенный Chromium — шаг 4</div>
    </section>
  )
}
