/** Referencia pública de un área de preparación (catálogo global). */
export interface AreaRef {
  id: number;
  name: string;
  color: string;
}

export interface WorkAreaRef {
  id: number;
  name: string;
}

/** Referencia pública de una unidad de medida (catálogo global). */
export interface UnitRef {
  id: number;
  name: string;
  abbreviation: string;
}

/** Opción/adicional elegido en una línea de pedido (snapshot). */
export interface SelectedOptionSnapshot {
  optionId: number;
  groupName: string;
  optionName: string;
  priceDelta: string;
}
