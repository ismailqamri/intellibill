"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import RowActionMenu from "@/components/RowActionMenu";
import { Boxes, CircleAlert, IndianRupee, Package, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { purchaseUnits } from "@/lib/purchaseMath.mjs";
import { useHasPermission } from "@/lib/usePermission";
import { useGlobalSearchSync } from "@/hooks/useGlobalSearchSync";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

type Product = {
  _id: string;
  name: string;
  category?: string;
  price?: number;
  stock: number;
  unit?: string;
  purchaseUnit?: string;
  purchaseConversionFactor?: number;
  reorderLevel?: number;
  gstRate: number;
  hsnCode?: string;
  createdAt?: string;
};

type ProductForm = {
  name: string;
  category: string;
  price: string;
  stock: string;
  unit: string;
  purchaseUnit: string;
  purchaseConversionFactor: string;
  reorderLevel: string;
  gstRate: string;
  hsnCode: string;
};

const emptyForm: ProductForm = {
  name: "",
  category: "",
  price: "",
  stock: "0",
  unit: "",
  purchaseUnit: "",
  purchaseConversionFactor: "",
  reorderLevel: "10",
  gstRate: "18",
  hsnCode: "",
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function getProducts(data: Product[] | { products?: Product[]; data?: Product[] }): Product[] {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.products)) return data.products;
  if (Array.isArray(data.data)) return data.data;
  return [];
}

function getProduct(data: Product & { product?: Product; data?: Product }): Product | null {
  return data?.product || data?.data || (data?._id ? data : null);
}

export default function InventoryPage() {
  const router = useRouter();
  const canWriteInventory = useHasPermission("inventory:write");
  const canDeleteInventory = useHasPermission("inventory:delete");

  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  useGlobalSearchSync("/inventory", setSearch);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [stockFilter, setStockFilter] = useState("ALL");

  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductForm>(emptyForm);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadProducts = useCallback(async () => {
    try {
      setLoading(true);
      setError("");

      const token = localStorage.getItem("token");

      if (!token) {
        router.replace("/login");
        return;
      }

      const response = await fetch(`${API_URL}/products`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to load products");
      }

      setProducts(getProducts(data));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load products"
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(loadProducts, 0);
    return () => window.clearTimeout(timer);
  }, [loadProducts]);

  const categories = useMemo(() => {
    return [
      "ALL",
      ...Array.from(
        new Set(
          products
            .map((product) => product.category?.trim())
            .filter(Boolean)
        )
      ).sort(),
    ];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();

    return products.filter((product) => {
      const matchesSearch =
        !query ||
        product.name.toLowerCase().includes(query) ||
        product.category?.toLowerCase().includes(query) ||
        product.hsnCode?.toLowerCase().includes(query);

      const matchesCategory =
        categoryFilter === "ALL" ||
        product.category === categoryFilter;

      const reorderLevel = Number(product.reorderLevel ?? 10);
      const isOut = Number(product.stock) <= 0;
      const isLow = Number(product.stock) > 0 &&
        Number(product.stock) <= reorderLevel;

      const matchesStock =
        stockFilter === "ALL" ||
        (stockFilter === "LOW" && isLow) ||
        (stockFilter === "OUT" && isOut) ||
        (stockFilter === "IN" && !isLow && !isOut);

      return matchesSearch && matchesCategory && matchesStock;
    });
  }, [products, search, categoryFilter, stockFilter]);

  const stats = useMemo(() => {
    const lowStock = products.filter((product) => {
      const reorderLevel = Number(product.reorderLevel ?? 10);
      return Number(product.stock) > 0 && Number(product.stock) <= reorderLevel;
    }).length;

    const outOfStock = products.filter(
      (product) => Number(product.stock) <= 0
    ).length;

    const totalUnits = products.reduce(
      (sum, product) => sum + Math.max(Number(product.stock) || 0, 0),
      0
    );

    const inventoryValue = products.reduce(
      (sum, product) =>
        sum +
        Math.max(Number(product.stock) || 0, 0) *
          (Number(product.price) || 0),
      0
    );

    return {
      total: products.length,
      lowStock,
      outOfStock,
      totalUnits,
      inventoryValue,
    };
  }, [products]);

  function openAddForm() {
    setEditingProduct(null);
    setForm(emptyForm);
    setError("");
    setMessage("");
    setShowForm(true);
  }

  function openEditForm(product: Product) {
    setEditingProduct(product);
    setForm({
      name: product.name || "",
      category: product.category || "",
      price: String(product.price ?? ""),
      stock: String(product.stock ?? 0),
      unit: product.unit ?? "",
      purchaseUnit: product.purchaseUnit ?? "",
      purchaseConversionFactor: product.purchaseConversionFactor?.toString() ?? "",
      reorderLevel: String(product.reorderLevel ?? 10),
      gstRate: String(product.gstRate ?? 0),
      hsnCode: product.hsnCode || "",
    });
    setError("");
    setMessage("");
    setShowForm(true);
  }

  function closeForm() {
    if (saving) return;
    setError("");
    setShowForm(false);
    setEditingProduct(null);
    setForm(emptyForm);
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    try {
      setSaving(true);
      setError("");
      setMessage("");

      if (!form.name.trim()) {
        setError("Product name is required.");
        return;
      }

      if ((!editingProduct || editingProduct.category) && !form.category.trim()) {
        setError("Category is required.");
        return;
      }

      const price = Number(form.price);
      const stock = Number(form.stock);
      const reorderLevel = Number(form.reorderLevel);
      const gstRate = Number(form.gstRate);

      if ((!editingProduct || editingProduct.price != null || !!form.price.trim()) && (!form.price.trim() || !Number.isFinite(price) || price < 0)) {
        setError("Enter a valid non-negative MRP.");
        return;
      }

      if (!Number.isFinite(stock) || stock < 0) {
        setError("Enter a valid stock quantity.");
        return;
      }

      if (!Number.isFinite(reorderLevel) || reorderLevel < 0) {
        setError("Enter a valid reorder level.");
        return;
      }

      if (![0, 5, 12, 18, 28].includes(gstRate)) {
        setError("Please select a valid GST rate.");
        return;
      }

      if ((form.purchaseUnit.trim() || form.purchaseConversionFactor.trim()) &&
          (!form.unit.trim() || !form.purchaseUnit.trim() || !form.purchaseConversionFactor.trim() ||
            !purchaseUnits(1, { baseUnit: form.unit, purchaseUnit: form.purchaseUnit, conversionFactor: form.purchaseConversionFactor }))) {
        setError("Enter an inventory unit, purchase unit and an explicit valid factor.");
        return;
      }

      const token = localStorage.getItem("token");

      const payload = {
        name: form.name.trim(),
        ...(form.category.trim() ? { category: form.category.trim() } : {}),
        ...(form.price.trim() ? { price } : {}),
        stock,
        unit: form.unit.trim(),
        purchaseUnit: form.purchaseUnit.trim(),
        purchaseConversionFactor: form.purchaseConversionFactor.trim(),
        reorderLevel,
        gstRate,
        hsnCode: form.hsnCode.trim(),
      };

      const url = editingProduct
        ? `${API_URL}/products/${editingProduct._id}`
        : `${API_URL}/products`;

      const response = await fetch(url, {
        method: editingProduct ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message ||
            `Failed to ${editingProduct ? "update" : "create"} product`
        );
      }

      const savedProduct = getProduct(data);

      if (savedProduct) {
        setProducts((previous) => {
          if (editingProduct) {
            return previous.map((product) =>
              product._id === savedProduct._id ? savedProduct : product
            );
          }

          return [savedProduct, ...previous];
        });
      } else {
        await loadProducts();
      }

      setMessage(
        editingProduct
          ? "Product updated successfully."
          : "Product added successfully."
      );

      closeForm();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save product"
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteProduct(product: Product) {
    const confirmed = window.confirm(
      `Delete "${product.name}"? This cannot be undone.`
    );

    if (!confirmed) return;

    try {
      setDeletingId(product._id);
      setError("");
      setMessage("");

      const token = localStorage.getItem("token");

      const response = await fetch(
        `${API_URL}/products/${product._id}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to delete product");
      }

      setProducts((previous) =>
        previous.filter((item) => item._id !== product._id)
      );

      setMessage("Product deleted successfully.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete product"
      );
    } finally {
      setDeletingId("");
    }
  }

  function stockStatus(product: Product) {
    const stock = Number(product.stock) || 0;
    const reorder = Number(product.reorderLevel ?? 10);

    if (stock <= 0) {
      return { label: "Out of stock", className: "inventory-status-out" };
    }

    if (stock <= reorder) {
      return { label: "Low stock", className: "inventory-status-low" };
    }

    return { label: "In stock", className: "inventory-status-good" };
  }

  if (loading) {
    return (
      <main className="inventory-page">
        <div className="inventory-loading">Loading inventory...</div>
      </main>
    );
  }

  return (
    <main className="inventory-page">
      <div className="inventory-shell">
        <header className="ib-hero">
          <div>
            <div className="ib-hello">Inventory management</div>
            <h1>Inventory</h1>
            <p>
              Manage products, MRP, GST and available stock.
            </p>
          </div>

          <div className="inventory-header-actions">
            <button
              type="button"
              className="inventory-secondary-button"
              onClick={loadProducts}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Refresh
            </button>

            {canWriteInventory && (
              <button
                type="button"
                className="ib-btn-primary"
                onClick={openAddForm}
              >
                ＋ Add Product
              </button>
            )}
          </div>
        </header>

        {message && <div className="inventory-message">{message}</div>}
        {error && !showForm && <div className="ib-error">{error}</div>}

        <section className="ib-kpis inventory-stats" aria-label="Inventory summary">
          <article className="ib-kpi">
            <div className="ib-kpi-top">
              <span className="ib-kpi-icon"><Package size={16} aria-hidden="true" /></span>
            </div>
            <div className="ib-kpi-label">Total Products</div>
            <div className="ib-kpi-value ib-num">{stats.total}</div>
          </article>

          <article className="ib-kpi">
            <div className="ib-kpi-top">
              <span className="ib-kpi-icon"><Boxes size={16} aria-hidden="true" /></span>
            </div>
            <div className="ib-kpi-label">Total Units</div>
            <div className="ib-kpi-value ib-num">{stats.totalUnits}</div>
          </article>

          <article className="ib-kpi warn">
            <div className="ib-kpi-top">
              <span className="ib-kpi-icon"><TriangleAlert size={16} aria-hidden="true" /></span>
            </div>
            <div className="ib-kpi-label">Low Stock</div>
            <div className="ib-kpi-value ib-num">{stats.lowStock}</div>
          </article>

          <article className="ib-kpi bad">
            <div className="ib-kpi-top">
              <span className="ib-kpi-icon"><CircleAlert size={16} aria-hidden="true" /></span>
            </div>
            <div className="ib-kpi-label">Out of Stock</div>
            <div className="ib-kpi-value ib-num">{stats.outOfStock}</div>
          </article>

          <article className="ib-kpi inventory-value-card">
            <div className="ib-kpi-top">
              <span className="ib-kpi-icon"><IndianRupee size={16} aria-hidden="true" /></span>
            </div>
            <div className="ib-kpi-label">Stock Value at MRP</div>
            <div className="ib-kpi-value ib-num">{formatCurrency(stats.inventoryValue)}</div>
          </article>
        </section>

        <Dialog open={showForm} onOpenChange={open => { if (!open) closeForm(); }}>
          <DialogContent className="ib-product-modal" showCloseButton={!saving}>
            <DialogHeader>
              <DialogTitle>{editingProduct ? "Edit Product" : "Add Product"}</DialogTitle>
              <DialogDescription>MRP is the customer-facing price including GST.</DialogDescription>
            </DialogHeader>
            {error && <div role="alert" className="ib-error">{error}</div>}
            <form
              className="inventory-form-grid"
              onSubmit={saveProduct}
            >
              <label>
                Product Name *
                <Input
                  value={form.name}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                  placeholder="e.g. Amul Milk 1L"
                  required
                />
              </label>

              <label>
                Category *
                <Input
                  value={form.category}
                  onChange={(event) =>
                    setForm({ ...form, category: event.target.value })
                  }
                  placeholder="e.g. Dairy"
                  required={!editingProduct || !!editingProduct.category}
                />
              </label>

              <label>
                MRP (Including GST) *
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.price}
                  onChange={(event) =>
                    setForm({ ...form, price: event.target.value })
                  }
                  placeholder="30.00"
                  required={!editingProduct || editingProduct.price != null}
                />
              </label>

              <label>
                Stock Quantity *
                <Input
                  type="number"
                  min="0"
                  step="any"
                  value={form.stock}
                  onChange={(event) =>
                    setForm({ ...form, stock: event.target.value })
                  }
                  required
                />
              </label>

              <label>
                Stock unit
                <Input
                  value={form.unit}
                  onChange={(event) =>
                    setForm({ ...form, unit: event.target.value })
                  }
                  placeholder="e.g. PCS, KG, Sheets"
                />
              </label>

              <label>
                Default Purchase Unit
                <Input value={form.purchaseUnit} placeholder="Optional, e.g. Packet"
                  onChange={event => setForm({ ...form, purchaseUnit: event.target.value })} />
              </label>
              <label>
                Inventory Units per Purchase Unit
                <Input type="number" min="0" step="any" value={form.purchaseConversionFactor} placeholder="Optional"
                  onChange={event => setForm({ ...form, purchaseConversionFactor: event.target.value })} />
              </label>

              <label>
                Reorder Level
                <Input
                  type="number"
                  min="0"
                  step="1"
                  value={form.reorderLevel}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      reorderLevel: event.target.value,
                    })
                  }
                />
              </label>

              <label>
                GST Rate
                <select
                  value={form.gstRate}
                  onChange={(event) =>
                    setForm({ ...form, gstRate: event.target.value })
                  }
                >
                  <option value="0">0%</option>
                  <option value="5">5%</option>
                  <option value="12">12%</option>
                  <option value="18">18%</option>
                  <option value="28">28%</option>
                </select>
              </label>

              <label>
                HSN Code
                <Input
                  value={form.hsnCode}
                  onChange={(event) =>
                    setForm({ ...form, hsnCode: event.target.value })
                  }
                  placeholder="Optional"
                />
              </label>

              <div className="inventory-form-actions">
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeForm}
                  disabled={saving}
                >
                  Cancel
                </Button>

                <Button
                  type="submit"
                  className="ib-btn-primary h-auto"
                  disabled={saving}
                >
                  {saving
                    ? "Saving..."
                    : editingProduct
                      ? "Update Product"
                      : "Save Product"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <section className="ib-card" aria-labelledby="inventory-products-heading">
          <div className="ib-card-head inventory-table-heading">
            <div>
              <h2 id="inventory-products-heading">Products</h2>
              <p>{filteredProducts.length} products shown</p>
            </div>

            <div className="inventory-filters">
              <div className="inventory-search">
                <Search size={15} aria-hidden="true" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search products..."
                  aria-label="Search products"
                />
              </div>

              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value)}
              >
                {categories.map((category) => (
                  <option key={category} value={category}>
                    {category === "ALL" ? "All Categories" : category}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by stock status"
                value={stockFilter}
                onChange={(event) => setStockFilter(event.target.value)}
              >
                <option value="ALL">All Stock</option>
                <option value="IN">In Stock</option>
                <option value="LOW">Low Stock</option>
                <option value="OUT">Out of Stock</option>
              </select>
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="inventory-empty">
              <span className="ib-kpi-icon"><Package size={16} aria-hidden="true" /></span>
              <h3>No products found</h3>
              <p>
                {products.length === 0
                  ? "Add your first product to start managing inventory."
                  : "Try changing your search or filters."}
              </p>

              {products.length === 0 && canWriteInventory && (
                <button
                  type="button"
                  className="ib-btn-primary"
                  onClick={openAddForm}
                >
                  ＋ Add Product
                </button>
              )}
            </div>
          ) : (
            <div className="inventory-table-wrap">
              <table className="inventory-table">
                <thead>
                  <tr>
                    <th scope="col">Product</th>
                    <th scope="col" className="inventory-col-category">Category</th>
                    <th scope="col" className="inventory-col-price inventory-number">MRP (Incl. GST)</th>
                    <th scope="col" className="inventory-col-gst inventory-number">GST</th>
                    <th scope="col" className="inventory-col-stock inventory-number">Stock</th>
                    <th scope="col" className="inventory-col-reorder inventory-number">Reorder</th>
                    <th scope="col" className="inventory-col-status">Status</th>
                    <th scope="col" className="inventory-col-hsn">HSN</th>
                    {(canWriteInventory || canDeleteInventory) && (
                      <th scope="col" className="inventory-row-actions">Actions</th>
                    )}
                  </tr>
                </thead>

                <tbody>
                  {filteredProducts.map((product) => {
                    const status = stockStatus(product);

                    return (
                      <tr key={product._id}>
                        <td>
                          <div className="inventory-product-cell">
                            <div className="inventory-product-avatar">
                              {product.name.charAt(0).toUpperCase()}
                            </div>

                            <div>
                              <strong>{product.name}</strong>
                              <span>
                                {product._id.slice(-6).toUpperCase()}
                              </span>
                            </div>
                          </div>
                        </td>

                        <td>{product.category || "—"}</td>

                        <td className="inventory-price inventory-number">
                          {product.price == null ? "—" : formatCurrency(product.price)}
                        </td>

                        <td className="inventory-number">{product.gstRate ?? 0}%</td>

                        <td className="inventory-number">
                          <strong>{product.stock ?? 0}{product.unit ? ` ${product.unit}` : ""}</strong>
                        </td>

                        <td className="inventory-number">{product.reorderLevel ?? 10}</td>

                        <td>
                          <span
                            className={`inventory-status ${status.className}`}
                          >
                            {status.label}
                          </span>
                        </td>

                        <td>{product.hsnCode || "—"}</td>

                        {(canWriteInventory || canDeleteInventory) && (
                          <td className="inventory-row-actions">
                            <RowActionMenu
                              label={`Actions for product ${product.name}`}
                              busyLabel={deletingId === product._id ? "Deleting product" : undefined}
                              actions={[
                                canWriteInventory && { label: "Edit Product", onSelect: () => openEditForm(product) },
                                canDeleteInventory && {
                                  label: deletingId === product._id ? "Deleting…" : "Delete Product",
                                  destructive: true,
                                  disabled: deletingId === product._id,
                                  onSelect: () => deleteProduct(product),
                                },
                              ]}
                            />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
