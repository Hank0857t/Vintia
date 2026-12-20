const modules = [
  'Inventario y compras',
  'Caja y movimientos',
  'Mesas, sesiones y cuentas',
  'Pedidos en tiempo real',
  'Asistencia y turnos',
  'Historial y dashboard',
];

export function App(): React.JSX.Element {
  return (
    <main className="shell">
      <p className="eyebrow">Vintia · Panel del personal</p>
      <h1>Base del proyecto lista</h1>
      <p className="lead">
        Fase 1 completada: monorepo, modelo de datos y configuración inicial. Las pantallas se
        construirán en la Fase 5.
      </p>
      <ul className="modules">
        {modules.map((module) => (
          <li key={module}>{module}</li>
        ))}
      </ul>
    </main>
  );
}
