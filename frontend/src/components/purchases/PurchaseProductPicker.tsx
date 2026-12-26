import { useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { matchPurchaseProducts, productNameKey } from "@/lib/purchaseProductMatch";
import { productStockLabel } from "@/lib/productStock";
import styles from "./purchase-product-picker.module.css";

export type PurchaseProduct = {
  _id: string;
  name: string;
  category?: string;
  price?: number;
  stock: number;
  stockRecorded?: boolean;
  unit?: string;
  purchaseUnit?: string;
  purchaseConversionFactor?: number;
  reorderLevel?: number;
  supplier?: string;
  gstRate?: number;
  hsnCode?: string;
  sku?: string;
  barcode?: string;
};

const price = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export default function PurchaseProductPicker({ products, inputRef, query, selected, disabled, onQuery, onSelect, onNewName }: {
  products: PurchaseProduct[];
  inputRef?: Ref<HTMLInputElement>;
  query: string;
  selected: string;
  disabled: boolean;
  onQuery: (value: string) => void;
  onSelect: (product: PurchaseProduct, focusQuantity?: boolean) => void;
  onNewName: () => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const selecting = useRef(false);
  const { exact, automatic, identifierMatches, suggestions } = matchPurchaseProducts(products, query);
  const canCreate = !!productNameKey(query) && exact.length === 0 && identifierMatches.length === 0 && !selected;
  const expanded = open && !disabled;
  const activeIndex = Math.min(active, suggestions.length - 1);

  function select(product: PurchaseProduct) {
    selecting.current = true;
    onSelect(product);
    selecting.current = false;
    setOpen(false);
    setActive(-1);
  }

  function continueWithNewName() {
    setOpen(false);
    onNewName();
  }

  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && event.repeat) {
      event.preventDefault();
      return;
    }
    if (event.key === "Escape" && expanded) {
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(Math.max(0, Math.min(activeIndex + step, suggestions.length - 1)));
    } else if (event.key === "Enter" && expanded) {
      event.preventDefault();
      if (activeIndex >= 0) select(suggestions[activeIndex]);
      else if (automatic) select(automatic);
      else if (canCreate) continueWithNewName();
    }
  }

  return (
    <div className={`purchases-product-field ${styles.picker}`} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        setOpen(false);
        setActive(-1);
        if (!selected && automatic && !selecting.current) onSelect(automatic, false);
      }
    }}>
      <label htmlFor={`${listId}-input`}><span>Existing Product</span></label>
      <input ref={inputRef} id={`${listId}-input`} role="combobox" aria-autocomplete="list" autoComplete="off"
        aria-expanded={expanded && suggestions.length > 0}
        aria-controls={expanded && suggestions.length > 0 ? listId : undefined}
        aria-activedescendant={expanded && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        value={query} placeholder="Search by product name or HSN" disabled={disabled}
        onFocus={() => { if (!selected) setOpen(true); }} onClick={() => { if (!selected) setOpen(true); }}
        onChange={event => { onQuery(event.target.value); setActive(-1); setOpen(true); }}
        onKeyDown={handleKeys}
      />
      {canCreate && <small className={styles.indicator}>New product — will be created on save</small>}
      {expanded && suggestions.length > 0 && (
        <div className={styles.popup}>
          {exact.length > 1 && <p className={styles.hint}>Several products have this name. Choose one below.</p>}
          {automatic && <p className={styles.hint}>Press Enter to select the exact match.</p>}
          {suggestions.length > 0 && (
            <ul id={listId} role="listbox" aria-label="Matching products" className={styles.options}>
              {suggestions.map((product, index) => (
                <li id={`${listId}-${index}`} key={product._id} role="option"
                  aria-selected={index === activeIndex || selected === product._id}
                  onMouseDown={event => event.preventDefault()} onClick={() => select(product)}>
                  <strong>{product.name}</strong>
                  <small>{[product.category, productStockLabel(product), product.hsnCode && `HSN: ${product.hsnCode}`, typeof product.price === "number" && Number.isFinite(product.price) && `Selling price: ${price.format(product.price)}`].filter(Boolean).join(" · ")}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
