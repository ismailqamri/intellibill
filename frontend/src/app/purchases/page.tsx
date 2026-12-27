"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  CalendarDays,
  FileText,
  Package,
  Plus,
  RefreshCw,
  Receipt,
  ScanText,
  Search,
  Trash2,
  Truck,
  X,
  ExternalLink,
} from "lucide-react";
import PurchasePayments, { PurchasePaymentHistory, type PurchasePayment, type PaymentBill, type SettlementAdjustment } from "@/components/purchases/PurchasePayments";
import { usePurchasePaymentRefresh } from "@/lib/purchasePaymentRefresh";
import { useGlobalSearchSync } from "@/hooks/useGlobalSearchSync";
import PurchaseProductPicker, { type PurchaseProduct as Product } from "@/components/purchases/PurchaseProductPicker";
import { matchPurchaseProducts, productNameKey } from "@/lib/purchaseProductMatch";
import { purchaseLineAmounts, purchaseMoneyInput, purchaseTotals, purchaseUnits, reconcileSupplierPayable, type PurchaseCharge } from "@/lib/purchaseMath.mjs";
import OcrPurchaseModal, { getBillFileUrl } from "@/components/purchases/OcrPurchaseModal";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

type Supplier = {
  _id: string;
  name: string;
  phone?: string;
  whatsappNumber?: string;
  email?: string;
  address?: string;
  gstNumber?: string;
  creditDays?: number;
  notes?: string;
  isActive?: boolean;
};

type PurchaseItem = {
  product: string;
  productName: string;
  quantity: number;
  purchaseUnit?: string;
  baseUnit?: string;
  conversionFactor?: number;
  inventoryQuantity?: number;
  rate: number;
  discountPercent: number;
  discountAmount: number;
  gstRate: number;
  amount: number;
  hsnCode: string;
};

type DraftPurchaseItem = Omit<PurchaseItem, "product"> & (
  { product: string; newProduct?: never } | { product?: never; newProduct: true }
);

type Purchase = {
  _id: string;
  supplier?: Supplier;
  billNumber: string;
  purchaseDate?: string;
  items: PurchaseItem[];
  additionalCharges?: {
    name: string;
    hsnCode?: string;
    gstRate?: number;
    taxTreatment?: "taxable" | "non_taxable";
    amount: number;
    type?: string;
  }[];
  taxableAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalTax: number;
  roundOff?: number;
  beforeRoundOff?: number;
  supplierInvoiceTotal?: number;
  grandTotal: number;
  paidAmount: number;
  creditUsed?: number;
  balanceAmount: number;
  paymentStatus: string;
  payments?: PurchasePayment[];
  settlementAdjustments?: SettlementAdjustment[];
  dueDate?: string;
  notes?: string;
  billFileUrl?: string;
  billOriginalName?: string;
};

type DraftCharge = Omit<PurchaseCharge, "amount" | "gstRate"> & { id: number; amount: string; gstRate: string };

type PaymentMethod = "cash" | "upi" | "bank" | "card";

function formatCurrency(value: number | undefined) {
  return `₹${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(value?: string) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getToday() {
  return new Date().toISOString().split("T")[0];
}

function statusClass(status?: string) {
  switch (status) {
    case "SETTLED":
      return "purchases-status purchases-status-paid";
    case "PAID":
      return "purchases-status purchases-status-paid";
    case "PARTIAL":
      return "purchases-status purchases-status-partial";
    case "PENDING":
      return "purchases-status purchases-status-pending";
    default:
      return "purchases-status";
  }
}

export default function PurchasesPage() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [creatingSupplier, setCreatingSupplier] = useState(false);

  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [success, setSuccess] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [showOcrModal, setShowOcrModal] = useState(false);
  const [showNewSupplier, setShowNewSupplier] = useState(false);

  const [search, setSearch] = useState("");
  useGlobalSearchSync("/purchases", setSearch);

  // =====================================================
  // PURCHASE DETAILS
  // =====================================================

  const [supplierId, setSupplierId] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(getToday());
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");

  // =====================================================
  // EXISTING PRODUCT ITEM
  // =====================================================

  const [selectedProduct, setSelectedProduct] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const savingPurchaseLock = useRef(false);
  const addingItem = useRef(false);
  const productInput = useRef<HTMLInputElement>(null);
  const quantityInput = useRef<HTMLInputElement>(null);
  const [itemFeedback, setItemFeedback] = useState<{ type: "error" | "success"; message: string } | null>(null);

  useEffect(() => {
    if (itemFeedback?.type !== "success") return;
    const timeout = window.setTimeout(() => setItemFeedback(null), 2400);
    return () => window.clearTimeout(timeout);
  }, [itemFeedback]);
  const [quantity, setQuantity] = useState("1");
  const [purchaseUnit, setPurchaseUnit] = useState("");
  const [baseUnit, setBaseUnit] = useState("");
  const [conversionFactor, setConversionFactor] = useState("");
  const [rate, setRate] = useState("");
  const [discountPercent, setDiscountPercent] = useState("0");
  const [gstRate, setGstRate] = useState("18");
  const [hsnCode, setHsnCode] = useState("");

  const [items, setItems] = useState<DraftPurchaseItem[]>([]);

  // =====================================================
  // ROUND OFF
  // =====================================================

  const [supplierInvoiceTotal, setSupplierInvoiceTotal] = useState("");
  const [payableTouched, setPayableTouched] = useState(false);
  const payableInput = useRef<HTMLInputElement>(null);
  const [taxMode, setTaxMode] = useState<"intra" | "inter">("intra");
  const [chargeDrafts, setChargeDrafts] = useState<DraftCharge[]>([]);
  const nextChargeId = useRef(0);

  // =====================================================
  // PAYMENT
  // =====================================================

  const [paidAmount, setPaidAmount] = useState("");
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>("cash");
  const [paymentReference, setPaymentReference] = useState("");

  // =====================================================
  // NEW SUPPLIER
  // =====================================================

  const [newSupplierName, setNewSupplierName] = useState("");
  const [newSupplierPhone, setNewSupplierPhone] = useState("");
  const [newSupplierWhatsapp, setNewSupplierWhatsapp] = useState("");
  const [newSupplierEmail, setNewSupplierEmail] = useState("");
  const [newSupplierAddress, setNewSupplierAddress] = useState("");
  const [newSupplierGST, setNewSupplierGST] = useState("");
  const [newSupplierCreditDays, setNewSupplierCreditDays] = useState("0");
  const [newSupplierNotes, setNewSupplierNotes] = useState("");

  // =====================================================
  // VIEW PURCHASE
  // =====================================================

  const [paymentPurchase, setPaymentPurchase] = useState<Purchase | null>(null);
  const [viewPurchase, setViewPurchase] =
    useState<Purchase | null>(null);

  // =====================================================
  // FETCH DATA
  // =====================================================

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError("");

      const token = localStorage.getItem("token");

      if (!token) {
        throw new Error("Authentication token not found.");
      }

      const headers = {
        Authorization: `Bearer ${token}`,
      };

      const [
        supplierResponse,
        productResponse,
        purchaseResponse,
      ] = await Promise.all([
        fetch(`${API_URL}/suppliers`, { headers }),
        fetch(`${API_URL}/products`, { headers, cache: "no-store" }),
        fetch(`${API_URL}/purchases`, { headers }),
      ]);

      const [
        supplierData,
        productData,
        purchaseData,
      ] = await Promise.all([
        supplierResponse.json(),
        productResponse.json(),
        purchaseResponse.json(),
      ]);

      if (!supplierResponse.ok || !supplierData.success) {
        throw new Error(
          supplierData.message || "Failed to load suppliers."
        );
      }

      if (!productResponse.ok || !productData.success) {
        throw new Error(
          productData.message || "Failed to load products."
        );
      }

      if (!purchaseResponse.ok || !purchaseData.success) {
        throw new Error(
          purchaseData.message || "Failed to load purchases."
        );
      }

      setSuppliers(supplierData.suppliers || []);
      setProducts(productData.products || []);
      setPurchases(purchaseData.purchases || []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load purchase data."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchData();
  }, [fetchData]);

  // =====================================================
  // SELECTED SUPPLIER
  // =====================================================

  const selectedSupplier = useMemo(
    () =>
      suppliers.find(
        (supplier) => supplier._id === supplierId
      ),
    [suppliers, supplierId]
  );

  // =====================================================
  // FILTER PURCHASES
  // =====================================================

  const filteredPurchases = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return purchases;

    return purchases.filter((purchase) => {
      return (
        purchase.billNumber?.toLowerCase().includes(query) ||
        purchase.supplier?.name?.toLowerCase().includes(query) ||
        purchase.supplier?.phone?.toLowerCase().includes(query) ||
        purchase.paymentStatus?.toLowerCase().includes(query)
      );
    });
  }, [purchases, search]);

  // =====================================================
  // KPI
  // =====================================================

  const totalPurchases = purchases.length;

  const purchaseValue = useMemo(
    () =>
      purchases.reduce(
        (total, purchase) =>
          total + Number(purchase.grandTotal || 0),
        0
      ),
    [purchases]
  );

  const totalPaid = useMemo(
    () =>
      purchases.reduce(
        (total, purchase) =>
          total + Number(purchase.paidAmount || 0),
        0
      ),
    [purchases]
  );

  const totalOutstanding = useMemo(
    () =>
      purchases.reduce(
        (total, purchase) =>
          total + Number(purchase.balanceAmount || 0),
        0
      ),
    [purchases]
  );

  // =====================================================
  // PURCHASE CALCULATIONS
  // =====================================================

  const selectedInventoryProduct = products.find(product => product._id === selectedProduct);
  const unitPreview = purchaseUnits(Number(quantity), { baseUnit, purchaseUnit, conversionFactor });
  const charges: PurchaseCharge[] = chargeDrafts.map(charge => ({
    name: charge.name.trim(), amount: purchaseMoneyInput(charge.amount) ?? 0,
    taxTreatment: charge.taxTreatment,
    gstRate: charge.taxTreatment === "taxable" ? Number(charge.gstRate) : 0,
  }));
  const invalidCharge = charges.some(charge =>
    !charge.name || charge.amount <= 0 || !Number.isFinite(charge.gstRate) || charge.gstRate < 0 || charge.gstRate > 100);
  const { itemSubtotal, taxableCharges, nonTaxableCharges, taxableAmount, cgst, sgst, igst, totalTax,
    beforeRoundOff } = purchaseTotals(items, invalidCharge ? [] : charges, taxMode);
  const payable = reconcileSupplierPayable(beforeRoundOff, supplierInvoiceTotal);
  const payableError = payable.status === "missing"
    ? "Enter the final payable amount printed on the supplier invoice."
    : payable.status === "invalid" ? "Enter a non-negative currency amount with at most two decimal places." : "";
  const showPayableError = payableTouched && !!payableError;

  function updateCharge(id: number, changes: Partial<Omit<DraftCharge, "id">>) {
    setChargeDrafts(previous => previous.map(charge => charge.id === id ? { ...charge, ...changes } : charge));
  }

  function addCharge() {
    const id = ++nextChargeId.current;
    setChargeDrafts(previous => [...previous, { id, name: "", amount: "", taxTreatment: "non_taxable", gstRate: "0" }]);
  }

  const paid = Math.max(
    Number(paidAmount) || 0,
    0
  );

  const balance = payable.payable === null ? null : Math.max(
    0, Math.round(payable.payable * 100 - Math.round(paid * 100)) / 100
  );

  // =====================================================
  // RESET NEW SUPPLIER FORM
  // =====================================================

  const resetNewSupplierForm = () => {
    setNewSupplierName("");
    setNewSupplierPhone("");
    setNewSupplierWhatsapp("");
    setNewSupplierEmail("");
    setNewSupplierAddress("");
    setNewSupplierGST("");
    setNewSupplierCreditDays("0");
    setNewSupplierNotes("");
  };

  // =====================================================
  // RESET PURCHASE FORM
  // =====================================================

  function resetProductLine() {
    setSelectedProduct("");
    setProductQuery("");
    setQuantity("1");
    setPurchaseUnit("");
    setBaseUnit("");
    setConversionFactor("");
    setRate("");
    setDiscountPercent("0");
    setGstRate("18");
    setHsnCode("");
  }

  const resetForm = () => {
    setSupplierId("");
    setBillNumber("");
    setPurchaseDate(getToday());
    setDueDate("");
    setNotes("");

    resetProductLine();
    setItemFeedback(null);

    setItems([]);

    setSupplierInvoiceTotal("");
    setPayableTouched(false);
    setTaxMode("intra");
    setChargeDrafts([]);

    setPaidAmount("");
    setPaymentMethod("cash");
    setPaymentReference("");

    resetNewSupplierForm();

    setError("");
    setSaveError("");
    setSuccess("");
  };

  const closeForm = () => {
    if (
      saving ||
      creatingSupplier
    ) {
      return;
    }

    resetForm();
    setShowForm(false);
    setShowNewSupplier(false);
  };

  // =====================================================
  // EXISTING PRODUCT SELECT
  // =====================================================

  const handleProductChange = (product: Product, focusQuantity = true) => {
    if (product._id === selectedProduct) {
      if (focusQuantity) quantityInput.current?.focus();
      return;
    }
    setSelectedProduct(product._id);
    setProductQuery(product.name);
    setBaseUnit(product.unit || "");
    setPurchaseUnit(product.purchaseUnit || product.unit || "");
    setConversionFactor(product.purchaseConversionFactor == null ? "" : String(product.purchaseConversionFactor));
    setItemFeedback(current => current?.type === "error" ? null : current);
    setRate("");
    setDiscountPercent("0");
    setGstRate(String(product.gstRate ?? 18));
    setHsnCode(product.hsnCode || "");
    if (focusQuantity) quantityInput.current?.focus();
  };

  function updateProductQuery(value: string) {
    setProductQuery(value);
    setItemFeedback(current => current?.type === "error" ? null : current);
    if (selectedProduct) {
      setSelectedProduct("");
      setPurchaseUnit("");
      setBaseUnit("");
      setConversionFactor("");
      setRate("");
      setDiscountPercent("0");
      setGstRate("18");
      setHsnCode("");
    }
  }

  // =====================================================
  // CREATE NEW SUPPLIER
  // =====================================================

  const createNewSupplier = async () => {
    try {
      setCreatingSupplier(true);
      setError("");
      setSuccess("");

      const token = localStorage.getItem("token");

      if (!token) {
        throw new Error(
          "Authentication token not found."
        );
      }

      if (!newSupplierName.trim()) {
        throw new Error(
          "Please enter the supplier name."
        );
      }

      if (!newSupplierPhone.trim()) {
        throw new Error(
          "Please enter the supplier phone number."
        );
      }

      const creditDays =
        Number(newSupplierCreditDays);

      if (
        !Number.isFinite(creditDays) ||
        creditDays < 0
      ) {
        throw new Error(
          "Credit days cannot be negative."
        );
      }

      const response = await fetch(
        `${API_URL}/suppliers`,
        {
          method: "POST",
          headers: {
            "Content-Type":
              "application/json",
            Authorization:
              `Bearer ${token}`,
          },
          body: JSON.stringify({
            name: newSupplierName.trim(),
            phone: newSupplierPhone.trim(),
            whatsappNumber:
              newSupplierWhatsapp.trim(),
            email:
              newSupplierEmail.trim(),
            address:
              newSupplierAddress.trim(),
            gstNumber:
              newSupplierGST.trim(),
            creditDays,
            notes:
              newSupplierNotes.trim(),
            isActive: true,
          }),
        }
      );

      const data =
        await response.json();

      if (
        !response.ok ||
        !data.success
      ) {
        throw new Error(
          data.message ||
            "Failed to create supplier."
        );
      }

      const createdSupplier: Supplier =
        data.supplier;

      if (!createdSupplier?._id) {
        throw new Error(
          "Supplier was created but its ID was not returned."
        );
      }

      // Add supplier to current list
      setSuppliers((current) => [
        createdSupplier,
        ...current,
      ]);

      // Automatically select supplier
      setSupplierId(
        createdSupplier._id
      );

      resetNewSupplierForm();

      setShowNewSupplier(false);

      setSuccess(
        "New supplier created and selected for this purchase."
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to create supplier."
      );
    } finally {
      setCreatingSupplier(false);
    }
  };

  // =====================================================
  // ADD EXISTING PRODUCT ITEM
  // =====================================================

  const addItem = () => {
    if (addingItem.current || savingPurchaseLock.current) return;
    const showItemError = (message: string) => setItemFeedback({ type: "error", message });
    setError("");

    const name = productQuery.trim();
    if (!productNameKey(name)) {
      showItemError("Enter a product name or choose a match.");
      return;
    }
    const matches = matchPurchaseProducts(products, name);
    const product = selectedProduct ? products.find(item => item._id === selectedProduct) : matches.automatic;
    if (!product && (selectedProduct || matches.exact.length || matches.identifierMatches.length)) {
      showItemError("Choose the intended product from the matching results.");
      productInput.current?.focus();
      return;
    }

    const itemQuantity =
      Number(quantity);

    const itemRate =
      Number(rate);

    const itemDiscount =
      Number(discountPercent);

    const itemGstRate =
      Number(gstRate);

    if (
      !Number.isFinite(
        itemQuantity
      ) ||
      itemQuantity <= 0
    ) {
      showItemError(
        "Quantity must be greater than zero."
      );
      return;
    }

    if (
      !rate.trim() || !Number.isFinite(itemRate) ||
      itemRate < 0
    ) {
      showItemError(
        "Enter a valid purchase rate."
      );
      return;
    }

    if (
      !Number.isFinite(
        itemDiscount
      ) ||
      itemDiscount < 0 ||
      itemDiscount > 100
    ) {
      showItemError(
        "Discount must be between 0% and 100%."
      );
      return;
    }

    if (
      !Number.isFinite(
        itemGstRate
      ) ||
      itemGstRate < 0
    ) {
      showItemError(
        "GST rate cannot be negative."
      );
      return;
    }

    const units = purchaseUnits(itemQuantity, { baseUnit: baseUnit || product?.unit || "",
      purchaseUnit: purchaseUnit || product?.unit || "", conversionFactor });
    if (!units) {
      showItemError("Enter distinct purchase and inventory units and an explicit factor for a unit conversion.");
      return;
    }
    const { discountAmount: roundedDiscount, amount: roundedTaxable } = purchaseLineAmounts(itemQuantity, itemRate, itemDiscount);
    if (purchaseMoneyInput(roundedDiscount) == null || purchaseMoneyInput(roundedTaxable) == null) {
      showItemError("The purchase line total is too large.");
      return;
    }

    const newItem: DraftPurchaseItem = {
      ...(product ? { product: product._id } : { newProduct: true as const }),
      productName: product?.name || name,
      ...units,

      quantity:
        itemQuantity,

      rate:
        itemRate,

      discountPercent:
        itemDiscount,

      discountAmount:
        roundedDiscount,

      gstRate:
        itemGstRate,

      amount:
        roundedTaxable,

      hsnCode:
        hsnCode ||
        product?.hsnCode ||
        "",
    };

    appendPurchaseLine(newItem);
  };

  function appendPurchaseLine(item: DraftPurchaseItem) {
    if (addingItem.current) return;
    addingItem.current = true;
    setItems(current => [...current, item]);
    resetProductLine();
    setItemFeedback({ type: "success", message: `${item.productName} added.` });

    // Focus the cleared search after React has applied the line reset.
    window.requestAnimationFrame(() => {
      addingItem.current = false;
      productInput.current?.focus();
    });
  }

  function handleEntryEnter(event: KeyboardEvent<HTMLElement>, onEnter: () => void) {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onEnter();
  }

  // =====================================================
  // REMOVE ITEM
  // =====================================================

  const removeItem = (
    index: number
  ) => {
    setItems((current) =>
      current.filter(
        (_, itemIndex) =>
          itemIndex !== index
      )
    );
  };

  // =====================================================
  // SAVE PURCHASE
  // =====================================================

  const handleSavePurchase =
    async () => {
      if (savingPurchaseLock.current) return;
      savingPurchaseLock.current = true;
      try {
        setSaving(true);
        setSaveError("");
        setError("");
        setSuccess("");

        const token =
          localStorage.getItem(
            "token"
          );

        if (!token) {
          throw new Error(
            "Authentication token not found."
          );
        }

        if (!supplierId) {
          throw new Error(
            "Please select a supplier."
          );
        }

        if (!billNumber.trim()) {
          throw new Error(
            "Please enter the supplier bill number."
          );
        }

        if (!purchaseDate) {
          throw new Error(
            "Please select a purchase date."
          );
        }

        if (items.length === 0) {
          throw new Error(
            "Please add at least one product."
          );
        }

        if (invalidCharge) throw new Error("Complete or remove each additional charge.");
        if (payable.status !== "ready") {
          setPayableTouched(true);
          payableInput.current?.focus();
          return;
        }

        if (paidAmount.trim() && (purchaseMoneyInput(paidAmount) === null || Number(paidAmount) < 0)) {
          throw new Error("Enter a non-negative paid amount with at most two decimal places.");
        }
        if (paid > payable.payable) {
          throw new Error("Paid amount cannot be greater than the purchase total.");
        }

        const payments =
          paid > 0
            ? [
                {
                  amount:
                    paid,

                  method:
                    paymentMethod,

                  reference:
                    paymentReference.trim(),
                },
              ]
            : [];

        const payload = {
          supplier:
            supplierId,

          billNumber:
            billNumber.trim(),

          purchaseDate,

          items:
            items.map(
              (item) => ({
                product: item.product,
                newProduct: item.newProduct,
                purchaseUnit: item.purchaseUnit,
                baseUnit: item.baseUnit,
                conversionFactor: item.conversionFactor,

                productName:
                  item.productName,

                quantity:
                  item.quantity,

                rate:
                  item.rate,

                discountPercent:
                  item.discountPercent,

                discountAmount:
                  item.discountAmount,

                gstRate:
                  item.gstRate,

                amount:
                  item.amount,

                hsnCode:
                  item.hsnCode,
              })
            ),

          taxableAmount:
            Number(
              taxableAmount.toFixed(2)
            ),

          cgst:
            Number(
              cgst.toFixed(2)
            ),

          sgst:
            Number(
              sgst.toFixed(2)
            ),

          igst,
          taxMode,
          supplierInvoiceTotal: payable.payable,
          additionalCharges: charges,

          totalTax:
            Number(
              totalTax.toFixed(2)
            ),

          grandTotal: payable.payable,

          payments,

          dueDate:
            dueDate ||
            undefined,

          notes:
            notes.trim(),
        };

        const response =
          await fetch(
            `${API_URL}/purchases`,
            {
              method: "POST",
              headers: {
                "Content-Type":
                  "application/json",

                Authorization:
                  `Bearer ${token}`,
              },

              body:
                JSON.stringify(
                  payload
                ),
            }
          );

        const data =
          await response.json();

        if (
          !response.ok ||
          !data.success
        ) {
          throw new Error(
            data.message ||
              "Failed to create purchase."
          );
        }

        setSuccess(
          "Purchase created successfully and inventory stock updated."
        );

        await fetchData();

        resetForm();
        setShowForm(false);
      } catch (err) {
        setSaveError(
          err instanceof Error
            ? err.message
            : "Unable to create purchase."
        );
      } finally {
        savingPurchaseLock.current = false;
        setSaving(false);
      }
    };

  // =====================================================
  // VIEW PURCHASE
  // =====================================================

  const openPurchase =
    async (
      purchaseId: string
    ) => {
      try {
        setError("");

        const token =
          localStorage.getItem(
            "token"
          );

        if (!token) {
          throw new Error(
            "Authentication token not found."
          );
        }

        const response =
          await fetch(
            `${API_URL}/purchases/${purchaseId}`,
            {
              headers: {
                Authorization:
                  `Bearer ${token}`,
              },
            }
          );

        const data =
          await response.json();

        if (
          !response.ok ||
          !data.success
        ) {
          throw new Error(
            data.message ||
              "Unable to load purchase."
          );
        }

        setViewPurchase(
          data.purchase
        );
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load purchase."
        );
      }
    };

  usePurchasePaymentRefresh(() => {
    void fetchData();
    if (viewPurchase) void openPurchase(viewPurchase._id);
  });

  function paymentRecorded(bill: PaymentBill) {
    setPurchases(previous => previous.map(p => p._id === bill._id ? { ...p, ...bill, supplier: p.supplier } : p));
    setViewPurchase(previous => previous?._id === bill._id ? { ...previous, ...bill } : previous);
    setPaymentPurchase(null);
    setSuccess("Supplier payment recorded. Purchase, supplier payable and accounting balances are updated.");
  }

  // =====================================================
  // UI
  // =====================================================

  return (
    <main className="purchases-page">

      {/* =================================================
          HEADER
      ================================================= */}

      <div className="purchases-header">

        <div>

          <div className="purchases-eyebrow">
            <Package size={15} />
            Purchase Management
          </div>

          <h1>
            Purchases
          </h1>

          <p>
            Record supplier purchases,
            manage payments and keep
            inventory updated.
          </p>

        </div>

        <div className="purchases-header-actions">

          <button
            type="button"
            className="purchases-refresh-btn"
            onClick={fetchData}
            disabled={loading}
          >
            <RefreshCw
              size={16}
              className={
                loading
                  ? "purchases-spin"
                  : ""
              }
            />

            Refresh
          </button>

          <button
            type="button"
            className="purchases-ocr-btn"
            onClick={() => setShowOcrModal(true)}
          >
            <ScanText size={17} />
            Scan / Upload Bill
          </button>

          <button
            type="button"
            className="purchases-primary-btn"
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
          >
            <Plus size={17} />
            New Purchase
          </button>

        </div>

      </div>

      {/* =================================================
          ALERTS
      ================================================= */}

      {error && (
        <div className="purchases-alert purchases-alert-error">

          <strong>
            Error:
          </strong>

          <span>
            {error}
          </span>

          <button
            type="button"
            onClick={() =>
              setError("")
            }
            aria-label="Close error"
          >
            <X size={16} />
          </button>

        </div>
      )}

      {success && (
        <div className="purchases-alert purchases-alert-success">

          <strong>
            Success:
          </strong>

          <span>
            {success}
          </span>

          <button
            type="button"
            onClick={() =>
              setSuccess("")
            }
            aria-label="Close success"
          >
            <X size={16} />
          </button>

        </div>
      )}

      {/* =================================================
          KPI
      ================================================= */}

      <section className="purchases-kpi-grid">

        <div className="purchases-kpi-card">

          <div className="purchases-kpi-icon">
            <Receipt size={19} />
          </div>

          <div>

            <span>
              Total Purchases
            </span>

            <strong>
              {totalPurchases}
            </strong>

            <small>
              Purchase records
            </small>

          </div>

        </div>

        <div className="purchases-kpi-card">

          <div className="purchases-kpi-icon">
            <Package size={19} />
          </div>

          <div>

            <span>
              Purchase Value
            </span>

            <strong>
              {formatCurrency(
                purchaseValue
              )}
            </strong>

            <small>
              Total purchase value
            </small>

          </div>

        </div>

        <div className="purchases-kpi-card">

          <div className="purchases-kpi-icon">
            <Truck size={19} />
          </div>

          <div>

            <span>
              Paid Amount
            </span>

            <strong>
              {formatCurrency(
                totalPaid
              )}
            </strong>

            <small>
              Amount paid to suppliers
            </small>

          </div>

        </div>

        <div className="purchases-kpi-card purchases-kpi-highlight">

          <div className="purchases-kpi-icon">
            <FileText size={19} />
          </div>

          <div>

            <span>
              Outstanding
            </span>

            <strong>
              {formatCurrency(
                totalOutstanding
              )}
            </strong>

            <small>
              Supplier balance
            </small>

          </div>

        </div>

      </section>

      {/* =================================================
          SEARCH
      ================================================= */}

      <section className="purchases-toolbar">

        <div className="purchases-search">

          <Search size={17} />

          <input
            type="text"
            placeholder="Search bill number, supplier or status..."
            value={search}
            onChange={(event) =>
              setSearch(
                event.target.value
              )
            }
          />

        </div>

        <div className="purchases-toolbar-count">
          {filteredPurchases.length} records
        </div>

      </section>

      {/* =================================================
          HISTORY
      ================================================= */}

      <section className="purchases-table-card">

        <div className="purchases-table-heading">

          <div>

            <h2>
              Purchase History
            </h2>

            <p>
              Supplier purchases and
              payment status.
            </p>

          </div>

          <span>
            {filteredPurchases.length} purchases
          </span>

        </div>

        {loading ? (
          <div className="purchases-loading">

            <RefreshCw
              size={22}
              className="purchases-spin"
            />

            <span>
              Loading purchases...
            </span>

          </div>
        ) : (
          <div className="purchases-table-wrap">

            <table className="purchases-table">

              <thead>

                <tr>
                  <th>
                    Bill Number
                  </th>

                  <th>
                    Date
                  </th>

                  <th>
                    Supplier
                  </th>

                  <th>
                    Total
                  </th>

                  <th>
                    Paid
                  </th>

                  <th>
                    Balance
                  </th>

                  <th>
                    Status
                  </th>

                  <th>
                    Action
                  </th>
                </tr>

              </thead>

              <tbody>

                {filteredPurchases.length ===
                0 ? (
                  <tr>

                    <td colSpan={8}>

                      <div className="purchases-empty">

                        <Package size={28} />

                        <strong>
                          No purchases found
                        </strong>

                        <span>
                          Create your first
                          purchase to get
                          started.
                        </span>

                      </div>

                    </td>

                  </tr>
                ) : (
                  filteredPurchases.map(
                    (purchase) => (
                      <tr
                        key={
                          purchase._id
                        }
                      >

                        <td>
                          <strong>
                            {
                              purchase.billNumber ||
                              "—"
                            }
                          </strong>
                        </td>

                        <td>
                          {formatDate(
                            purchase.purchaseDate
                          )}
                        </td>

                        <td>

                          <div className="purchases-person">

                            <strong>
                              {
                                purchase
                                  .supplier
                                  ?.name ||
                                "—"
                              }
                            </strong>

                            {purchase
                              .supplier
                              ?.phone && (
                              <span>
                                {
                                  purchase
                                    .supplier
                                    .phone
                                }
                              </span>
                            )}

                          </div>

                        </td>

                        <td>
                          {formatCurrency(
                            purchase.grandTotal
                          )}
                        </td>

                        <td>
                          {formatCurrency(
                            purchase.paidAmount
                          )}
                        </td>

                        <td>
                          {formatCurrency(
                            purchase.balanceAmount
                          )}
                        </td>

                        <td>

                          <span
                            className={statusClass(
                              purchase.paymentStatus
                            )}
                          >
                            {
                              purchase.paymentStatus ||
                              "—"
                            }
                          </span>

                        </td>

                        <td>

                          <button
                            type="button"
                            className="purchases-view-btn"
                            onClick={() =>
                              openPurchase(
                                purchase._id
                              )
                            }
                          >
                            View
                          </button>
                          <button type="button" className="purchases-view-btn" disabled={purchase.balanceAmount <= 0} onClick={() => { setViewPurchase(null); setPaymentPurchase(purchase); }}>Record Payment</button>

                        </td>

                      </tr>
                    )
                  )
                )}

              </tbody>

            </table>

          </div>
        )}

      </section>

      {/* =================================================
          NEW PURCHASE MODAL
      ================================================= */}

      {showForm && (
        <div className="purchases-modal-backdrop">

          <div className="purchases-modal">

            <div className="purchases-modal-header">

              <div>

                <div className="purchases-eyebrow">
                  <Receipt size={15} />
                  New Purchase
                </div>

                <h2>
                  Create Purchase
                </h2>

                <p>
                  Record a supplier bill
                  and update inventory.
                </p>

              </div>

              <button
                type="button"
                className="purchases-close-btn"
                onClick={closeForm}
                disabled={
                  saving ||
                  creatingSupplier
                }
              >
                <X size={19} />
              </button>

            </div>

            <div className="purchases-modal-body">

              {/* ==========================================
                  PURCHASE DETAILS
              ========================================== */}

              <section className="purchases-form-section">

                <div className="purchases-form-section-title">
                  <Truck size={17} />
                  Purchase Details
                </div>

                <div className="purchases-form-grid">

                  {/* SUPPLIER */}

                  <div className="purchases-supplier-field">

                    <label>

                      <span>
                        Supplier *
                      </span>

                      <select
                        value={
                          supplierId
                        }
                        onChange={(
                          event
                        ) =>
                          setSupplierId(
                            event.target.value
                          )
                        }
                      >

                        <option value="">
                          Select supplier
                        </option>

                        {suppliers.map(
                          (
                            supplier
                          ) => (
                            <option
                              key={
                                supplier._id
                              }
                              value={
                                supplier._id
                              }
                            >
                              {
                                supplier.name
                              }
                            </option>
                          )
                        )}

                      </select>

                      {selectedSupplier && (
                        <small className="purchases-field-help">

                          {selectedSupplier.phone ||
                            ""}

                          {selectedSupplier.gstNumber
                            ? ` · GSTIN: ${selectedSupplier.gstNumber}`
                            : ""}

                        </small>
                      )}

                    </label>

                    <button
                      type="button"
                      className="purchases-secondary-action"
                      onClick={() => {
                        setError("");
                        setShowNewSupplier(
                          true
                        );
                      }}
                      disabled={
                        saving ||
                        creatingSupplier
                      }
                    >
                      <Plus size={15} />
                      Add New Supplier
                    </button>

                  </div>

                  {/* BILL NUMBER */}

                  <label>

                    <span>
                      Bill Number *
                    </span>

                    <input
                      type="text"
                      placeholder="e.g. 792/23-24"
                      value={
                        billNumber
                      }
                      onChange={(
                        event
                      ) =>
                        setBillNumber(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  {/* PURCHASE DATE */}

                  <label>

                    <span>
                      Purchase Date *
                    </span>

                    <div className="purchases-input-icon">

                      <CalendarDays
                        size={16}
                      />

                      <input
                        type="date"
                        value={
                          purchaseDate
                        }
                        onChange={(
                          event
                        ) =>
                          setPurchaseDate(
                            event.target.value
                          )
                        }
                      />

                    </div>

                  </label>

                  {/* DUE DATE */}

                  <label>

                    <span>
                      Due Date
                    </span>

                    <div className="purchases-input-icon">

                      <CalendarDays
                        size={16}
                      />

                      <input
                        type="date"
                        value={
                          dueDate
                        }
                        onChange={(
                          event
                        ) =>
                          setDueDate(
                            event.target.value
                          )
                        }
                      />

                    </div>

                  </label>

                </div>

              </section>

              {/* ==========================================
                  PRODUCTS
              ========================================== */}

              <section className="purchases-form-section">

                <div className="purchases-form-section-title">
                  <Package size={17} />
                  Add Products
                </div>

                {/* EXISTING PRODUCT */}

                <div className="purchases-item-form purchases-converted-item-form" onKeyDown={event => handleEntryEnter(event, addItem)}>

                  <PurchaseProductPicker
                    products={products}
                    inputRef={productInput}
                    query={productQuery}
                    selected={selectedProduct}
                    disabled={saving}
                    onQuery={updateProductQuery}
                    onSelect={handleProductChange}
                    onNewName={() => quantityInput.current?.focus()}
                  />

                  <label>

                    <span>
                      Purchase Quantity
                    </span>

                    <input
                      ref={quantityInput}
                      type="number"
                      min="0"
                      step="any"
                      value={
                        quantity
                      }
                      onChange={(
                        event
                      ) =>
                        setQuantity(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  <label><span>Purchase Unit</span>
                    <input value={purchaseUnit} placeholder="e.g. Packet, Box"
                      onChange={event => { setPurchaseUnit(event.target.value); setConversionFactor(""); }} />
                  </label>
                  <label><span>Inventory Unit</span>
                    <input value={baseUnit} placeholder="e.g. PCS, KG"
                      readOnly={!!selectedInventoryProduct}
                      title={selectedInventoryProduct ? "Set this unit in Inventory." : undefined}
                      onChange={event => setBaseUnit(event.target.value)} />
                  </label>
                  <label><span>Conversion Factor</span>
                    <input type="number" min="0" step="any" placeholder="1"
                      value={conversionFactor} onChange={event => setConversionFactor(event.target.value)} />
                  </label>

                  <label>

                    <span>
                      Purchase Rate
                    </span>

                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      value={rate}
                      onChange={(
                        event
                      ) =>
                        setRate(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  <label>

                    <span>
                      Discount %
                    </span>

                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={
                        discountPercent
                      }
                      onChange={(
                        event
                      ) =>
                        setDiscountPercent(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  <label>

                    <span>
                      GST %
                    </span>

                    <select
                      aria-label="GST %"
                      value={
                        gstRate
                      }
                      onChange={(
                        event
                      ) =>
                        setGstRate(
                          event.target.value
                        )
                      }
                    >

                      <option value="0">
                        0%
                      </option>

                      <option value="5">
                        5%
                      </option>

                      <option value="12">
                        12%
                      </option>

                      <option value="18">
                        18%
                      </option>

                      <option value="28">
                        28%
                      </option>

                    </select>

                  </label>

                  <label>

                    <span>
                      HSN Code
                    </span>

                    <input
                      type="text"
                      placeholder="Optional"
                      value={
                        hsnCode
                      }
                      onChange={(
                        event
                      ) =>
                        setHsnCode(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  <button
                    type="button"
                    className="purchases-add-item-btn"
                    onClick={
                      addItem
                    }
                  >
                    <Plus size={16} />
                    Add
                  </button>

                </div>

                {unitPreview && unitPreview.conversionFactor !== 1 && (
                  <p className="purchases-field-help">
                    Adds {unitPreview.inventoryQuantity.toLocaleString("en-IN")} {unitPreview.baseUnit} to stock.
                    {rate.trim() && <> Effective unit cost before GST: ₹{(purchaseLineAmounts(Number(quantity), Number(rate), Number(discountPercent)).amount / unitPreview.inventoryQuantity).toLocaleString("en-IN", { maximumFractionDigits: 6 })}.</>}
                  </p>
                )}
                <p className="purchases-field-help">Press Enter in a product-entry field to add the line.</p>
                {itemFeedback && (
                  <p role={itemFeedback.type === "error" ? "alert" : "status"}
                    className={itemFeedback.type === "error" ? "purchases-alert purchases-alert-error" : "purchases-field-help"}>
                    {itemFeedback.message}
                  </p>
                )}

                {/* ITEMS TABLE */}

                <div className="purchases-items-table-wrap">

                  <table className="purchases-items-table">

                    <thead>

                      <tr>

                        <th>
                          Product
                        </th>

                        <th>
                          HSN
                        </th>

                        <th>
                          Qty
                        </th>

                        <th>
                          Rate
                        </th>

                        <th>
                          Discount
                        </th>

                        <th>
                          GST
                        </th>

                        <th>
                          Taxable
                        </th>

                        <th></th>

                      </tr>

                    </thead>

                    <tbody>

                      {items.length ===
                      0 ? (
                        <tr>

                          <td colSpan={8}>

                            <div className="purchases-items-empty">
                              No products
                              added yet.
                            </div>

                          </td>

                        </tr>
                      ) : (
                        items.map(
                          (
                            item,
                            index
                          ) => (
                            <tr
                              key={`${item.product}-${index}`}
                            >

                              <td>
                                <strong>
                                  {
                                    item.productName
                                  }
                                </strong>
                                {item.newProduct && <div className="purchases-field-help">New product — will be created on save</div>}
                              </td>

                              <td>
                                {
                                  item.hsnCode ||
                                  "—"
                                }
                              </td>

                              <td>
                                {
                                  item.quantity
                                }{item.purchaseUnit ? ` ${item.purchaseUnit}` : ""}
                                {item.conversionFactor != null && item.conversionFactor !== 1 && (
                                  <small className="purchases-field-help"> · Stock {item.inventoryQuantity} {item.baseUnit}</small>
                                )}
                              </td>

                              <td>
                                {formatCurrency(
                                  item.rate
                                )}
                              </td>

                              <td>
                                {
                                  item.discountPercent
                                }
                                % (
                                {formatCurrency(
                                  item.discountAmount
                                )}
                                )
                              </td>

                              <td>
                                {
                                  item.gstRate
                                }
                                %
                              </td>

                              <td>
                                {formatCurrency(
                                  item.amount
                                )}
                              </td>

                              <td>

                                <button
                                  type="button"
                                  className="purchases-remove-item-btn"
                                  onClick={() =>
                                    removeItem(
                                      index
                                    )
                                  }
                                  aria-label="Remove item"
                                >
                                  <Trash2
                                    size={15}
                                  />
                                </button>

                              </td>

                            </tr>
                          )
                        )
                      )}

                    </tbody>

                  </table>

                </div>

              </section>

              <section className="purchases-form-section" aria-label="Additional charges">
                <div className="purchases-form-section-title"><Receipt size={17} /> Additional Charges</div>
                {chargeDrafts.map((charge, index) => (
                  <div className="purchases-form-grid" key={charge.id} role="group" aria-label={`Charge ${index + 1}`}>
                    <label><span>Description</span><input placeholder="Freight, transport or other" value={charge.name}
                      onChange={event => updateCharge(charge.id, { name: event.target.value })} /></label>
                    <label><span>Amount</span><input type="number" min="0.01" step="0.01" value={charge.amount}
                      onChange={event => updateCharge(charge.id, { amount: event.target.value })} /></label>
                    <label><span>GST treatment</span><select aria-label="GST treatment" value={charge.taxTreatment}
                      onChange={event => updateCharge(charge.id, { taxTreatment: event.target.value === "taxable" ? "taxable" : "non_taxable" })}>
                      <option value="non_taxable">No GST</option><option value="taxable">Taxable</option>
                    </select></label>
                    {charge.taxTreatment === "taxable" && <label><span>Charge GST %</span>
                      <input type="number" min="0" max="100" step="0.01" value={charge.gstRate}
                        onChange={event => updateCharge(charge.id, { gstRate: event.target.value })} />
                    </label>}
                    <button type="button" className="purchases-secondary-action"
                      onClick={() => setChargeDrafts(previous => previous.filter(item => item.id !== charge.id))}>Remove charge</button>
                  </div>
                ))}
                <button type="button" className="purchases-secondary-action" onClick={addCharge}>Add charge</button>
                {invalidCharge && <p className="purchases-field-help">Complete or remove each charge to reconcile this bill.</p>}
              </section>

              {/* ==========================================
                  NOTES + SUMMARY
              ========================================== */}

              <section className="purchases-bottom-grid">

                <div className="purchases-form-section">

                  <div className="purchases-form-section-title">
                    <FileText size={17} />
                    Notes
                  </div>

                  <label>

                    <span>
                      Purchase Notes
                    </span>

                    <textarea
                      rows={5}
                      placeholder="Optional notes about this purchase..."
                      value={
                        notes
                      }
                      onChange={(
                        event
                      ) =>
                        setNotes(
                          event.target.value
                        )
                      }
                    />

                  </label>

                </div>

                <div className="purchases-summary-card">

                  <label><span>GST mode</span>
                    <select aria-label="GST mode" value={taxMode}
                      onChange={event => setTaxMode(event.target.value === "inter" ? "inter" : "intra")}>
                      <option value="intra">CGST + SGST</option><option value="inter">IGST</option>
                    </select>
                  </label>
                  <div className="purchases-summary-row"><span>Items after discounts</span><strong>{formatCurrency(itemSubtotal)}</strong></div>
                  {taxableCharges > 0 && <div className="purchases-summary-row"><span>Taxable charges</span><strong>{formatCurrency(taxableCharges)}</strong></div>}
                  {nonTaxableCharges > 0 && <div className="purchases-summary-row"><span>Charges without GST</span><strong>{formatCurrency(nonTaxableCharges)}</strong></div>}
                  {taxMode === "inter" && <div className="purchases-summary-row"><span>IGST</span><strong>{formatCurrency(igst)}</strong></div>}

                  <div className="purchases-summary-row">

                    <span>
                      Taxable Amount
                    </span>

                    <strong>
                      {formatCurrency(
                        taxableAmount
                      )}
                    </strong>

                  </div>

                  <div className="purchases-summary-row">

                    <span>
                      CGST
                    </span>

                    <strong>
                      {formatCurrency(
                        cgst
                      )}
                    </strong>

                  </div>

                  <div className="purchases-summary-row">

                    <span>
                      SGST
                    </span>

                    <strong>
                      {formatCurrency(
                        sgst
                      )}
                    </strong>

                  </div>

                  <div className="purchases-summary-row">

                    <span>
                      Total GST
                    </span>

                    <strong>
                      {formatCurrency(
                        totalTax
                      )}
                    </strong>

                  </div>

                  <div className="purchases-summary-row">

                    <span>
                      Amount Before Round-off
                    </span>

                    <strong>
                      {formatCurrency(
                        beforeRoundOff
                      )}
                    </strong>

                  </div>

                  <div className="purchases-summary-payment">
                    <label htmlFor="supplier-invoice-payable">
                      <span id="supplier-payable-label">Supplier Invoice Payable *</span>
                      <input
                        ref={payableInput}
                        id="supplier-invoice-payable"
                        type="text"
                        inputMode="decimal"
                        placeholder="0.00"
                        required
                        autoComplete="off"
                        aria-labelledby="supplier-payable-label"
                        aria-describedby={showPayableError ? "supplier-payable-error" : "supplier-payable-help"}
                        aria-invalid={showPayableError}
                        value={supplierInvoiceTotal}
                        onBlur={() => setPayableTouched(true)}
                        onChange={event => setSupplierInvoiceTotal(event.target.value)}
                      />
                    </label>
                  </div>
                  {showPayableError ? (
                    <p id="supplier-payable-error" className="purchases-alert purchases-alert-error" role="alert">{payableError}</p>
                  ) : (
                    <p id="supplier-payable-help" className="purchases-field-help">Enter the final payable printed on the bill.</p>
                  )}

                  <div className="purchases-summary-row">
                    <span>Round-off Adjustment</span>
                    <strong>{payable.roundOff === null ? "—" :
                      `${payable.roundOff < 0 ? "−" : payable.roundOff > 0 ? "+" : ""}${formatCurrency(Math.abs(payable.roundOff))}`}</strong>
                  </div>

                  <div className="purchases-summary-divider" />
                  <div className="purchases-summary-total">
                    <span>Grand Total</span>
                    <strong>{payable.payable === null ? "—" : formatCurrency(payable.payable)}</strong>
                  </div>

                  <div className="purchases-summary-payment">

                    <label>

                      <span>
                        Paid Amount
                      </span>

                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={
                          paidAmount
                        }
                        onChange={(
                          event
                        ) =>
                          setPaidAmount(
                            event.target.value
                          )
                        }
                        placeholder="0.00"
                      />

                    </label>

                    <label>

                      <span>
                        Payment Method
                      </span>

                      <select
                        value={
                          paymentMethod
                        }
                        onChange={(
                          event
                        ) =>
                          setPaymentMethod(
                            event.target
                              .value as PaymentMethod
                          )
                        }
                        disabled={
                          paid <= 0
                        }
                      >

                        <option value="cash">
                          Cash
                        </option>

                        <option value="upi">
                          UPI
                        </option>

                        <option value="bank">
                          Bank
                        </option>

                        <option value="card">
                          Card
                        </option>

                      </select>

                    </label>

                    {paid > 0 && (
                      <label>

                        <span>
                          Payment Reference
                        </span>

                        <input
                          type="text"
                          placeholder="Optional"
                          value={
                            paymentReference
                          }
                          onChange={(
                            event
                          ) =>
                            setPaymentReference(
                              event.target.value
                            )
                          }
                        />

                      </label>
                    )}

                  </div>

                  <div className="purchases-summary-balance">

                    <span>
                      Balance
                    </span>

                    <strong>
                      {balance === null ? "—" : formatCurrency(balance)}
                    </strong>

                  </div>

                </div>

              </section>

            </div>

            {saveError && <p className="purchases-alert purchases-alert-error" role="alert">{saveError}</p>}

            <div className="purchases-modal-footer">

              <button
                type="button"
                className="purchases-cancel-btn"
                onClick={
                  closeForm
                }
                disabled={
                  saving ||
                  creatingSupplier
                }
              >
                Cancel
              </button>

              <button
                type="button"
                className="purchases-save-btn"
                onClick={
                  handleSavePurchase
                }
                disabled={
                  saving ||
                  items.length === 0
                }
              >
                {saving ? (
                  <>
                    <RefreshCw
                      size={16}
                      className="purchases-spin"
                    />

                    Saving...
                  </>
                ) : (
                  <>
                    <Receipt size={16} />
                    Save Purchase
                  </>
                )}
              </button>

            </div>

          </div>

        </div>
      )}

      {/* =================================================
          ADD NEW SUPPLIER
      ================================================= */}

      {showNewSupplier && (
        <div className="purchases-modal-backdrop">

          <div
            className="purchases-modal"
            style={{
              maxWidth:
                "820px",
            }}
          >

            <div className="purchases-modal-header">

              <div>

                <div className="purchases-eyebrow">
                  <Truck size={15} />
                  Supplier
                </div>

                <h2>
                  Add New Supplier
                </h2>

                <p>
                  Add the supplier without
                  leaving the purchase screen.
                </p>

              </div>

              <button
                type="button"
                className="purchases-close-btn"
                onClick={() =>
                  setShowNewSupplier(
                    false
                  )
                }
                disabled={
                  creatingSupplier
                }
              >
                <X size={19} />
              </button>

            </div>

            <div className="purchases-modal-body">

              <section className="purchases-form-section">

                <div className="purchases-form-section-title">
                  <Truck size={17} />
                  Supplier Details
                </div>

                <div className="purchases-form-grid">

                  {/* NAME */}

                  <label>

                    <span>
                      Supplier Name *
                    </span>

                    <input
                      type="text"
                      placeholder="e.g. ABM Trading Company"
                      value={
                        newSupplierName
                      }
                      onChange={(
                        event
                      ) =>
                        setNewSupplierName(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  {/* PHONE */}

                  <label>

                    <span>
                      Phone *
                    </span>

                    <input
                      type="text"
                      placeholder="e.g. 9876543210"
                      value={
                        newSupplierPhone
                      }
                      onChange={(
                        event
                      ) =>
                        setNewSupplierPhone(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  {/* WHATSAPP */}

                  <label>

                    <span>
                      WhatsApp
                    </span>

                    <input
                      type="text"
                      placeholder="Optional"
                      value={
                        newSupplierWhatsapp
                      }
                      onChange={(
                        event
                      ) =>
                        setNewSupplierWhatsapp(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  {/* EMAIL */}

                  <label>

                    <span>
                      Email
                    </span>

                    <input
                      type="email"
                      placeholder="Optional"
                      value={
                        newSupplierEmail
                      }
                      onChange={(
                        event
                      ) =>
                        setNewSupplierEmail(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  {/* GST */}

                  <label>

                    <span>
                      GST Number
                    </span>

                    <input
                      type="text"
                      placeholder="e.g. 29ABCDE1234F1Z5"
                      value={
                        newSupplierGST
                      }
                      onChange={(
                        event
                      ) =>
                        setNewSupplierGST(
                          event.target.value
                        )
                      }
                    />

                  </label>

                  {/* CREDIT DAYS */}

                  <label>

                    <span>
                      Credit Days
                    </span>

                    <input
                      type="number"
                      min="0"
                      step="1"
                      placeholder="0"
                      value={
                        newSupplierCreditDays
                      }
                      onChange={(
                        event
                      ) =>
                        setNewSupplierCreditDays(
                          event.target.value
                        )
                      }
                    />

                  </label>

                </div>

                {/* ADDRESS */}

                <label
                  style={{
                    display:
                      "block",
                    marginTop:
                      "16px",
                  }}
                >

                  <span>
                    Address
                  </span>

                  <textarea
                    rows={3}
                    placeholder="Supplier address"
                    value={
                      newSupplierAddress
                    }
                    onChange={(
                      event
                    ) =>
                      setNewSupplierAddress(
                        event.target.value
                      )
                    }
                  />

                </label>

                {/* NOTES */}

                <label
                  style={{
                    display:
                      "block",
                    marginTop:
                      "16px",
                  }}
                >

                  <span>
                    Notes
                  </span>

                  <textarea
                    rows={3}
                    placeholder="Optional supplier notes..."
                    value={
                      newSupplierNotes
                    }
                    onChange={(
                      event
                    ) =>
                      setNewSupplierNotes(
                        event.target.value
                      )
                    }
                  />

                </label>

              </section>

            </div>

            <div className="purchases-modal-footer">

              <button
                type="button"
                className="purchases-cancel-btn"
                onClick={() =>
                  setShowNewSupplier(
                    false
                  )
                }
                disabled={
                  creatingSupplier
                }
              >
                Cancel
              </button>

              <button
                type="button"
                className="purchases-save-btn"
                onClick={
                  createNewSupplier
                }
                disabled={
                  creatingSupplier
                }
              >

                {creatingSupplier ? (
                  <>
                    <RefreshCw
                      size={16}
                      className="purchases-spin"
                    />

                    Creating...
                  </>
                ) : (
                  <>
                    <Truck size={16} />

                    Create Supplier
                  </>
                )}

              </button>

            </div>

          </div>

        </div>
      )}

      {/* =================================================
          VIEW PURCHASE
      ================================================= */}

      {viewPurchase && (
        <div className="purchases-modal-backdrop">

          <div className="purchases-view-modal">

            <div className="purchases-modal-header">

              <div>

                <div className="purchases-eyebrow">
                  <Receipt size={15} />
                  Purchase Details
                </div>

                <h2>
                  {
                    viewPurchase.billNumber
                  }
                </h2>

                <p>
                  {formatDate(
                    viewPurchase.purchaseDate
                  )}
                </p>

              </div>

              <button
                type="button"
                className="purchases-close-btn"
                onClick={() =>
                  setViewPurchase(
                    null
                  )
                }
              >
                <X size={19} />
              </button>

            </div>

            <div className="purchases-view-body">

              <div className="purchases-view-meta-grid">

                <div>

                  <span>
                    Supplier
                  </span>

                  <strong>
                    {
                      viewPurchase
                        .supplier
                        ?.name ||
                      "—"
                    }
                  </strong>

                </div>

                <div>

                  <span>
                    Phone
                  </span>

                  <strong>
                    {
                      viewPurchase
                        .supplier
                        ?.phone ||
                      "—"
                    }
                  </strong>

                </div>

                <div>

                  <span>
                    Payment Status
                  </span>

                  <strong>

                    <span
                      className={statusClass(
                        viewPurchase.paymentStatus
                      )}
                    >
                      {
                        viewPurchase.paymentStatus
                      }
                    </span>

                  </strong>

                </div>

                <div>

                  <span>
                    Due Date
                  </span>

                  <strong>
                    {formatDate(
                      viewPurchase.dueDate
                    )}
                  </strong>

                </div>

              </div>

              <div className="purchases-view-items">

                <h3>
                  Items
                </h3>

                <div className="purchases-table-wrap">

                  <table className="purchases-items-table">

                    <thead>

                      <tr>

                        <th>
                          Product
                        </th>

                        <th>
                          Qty
                        </th>

                        <th>
                          Rate
                        </th>

                        <th>
                          Discount
                        </th>

                        <th>
                          GST
                        </th>

                        <th>
                          Taxable
                        </th>

                      </tr>

                    </thead>

                    <tbody>

                      {viewPurchase.items?.map(
                        (
                          item,
                          index
                        ) => (
                          <tr
                            key={`${item.product}-${index}`}
                          >

                            <td>
                              <strong>
                                {
                                  item.productName
                                }
                              </strong>
                            </td>

                            <td>
                              {
                                item.quantity
                              }{item.purchaseUnit ? ` ${item.purchaseUnit}` : ""}
                                {item.conversionFactor != null && item.conversionFactor !== 1 && (
                                  <small className="purchases-field-help"> · Stock {item.inventoryQuantity} {item.baseUnit}</small>
                                )}
                            </td>

                            <td>
                              {formatCurrency(
                                item.rate
                              )}
                            </td>

                            <td>
                              {
                                item.discountPercent
                              }
                              % (
                              {formatCurrency(
                                item.discountAmount
                              )}
                              )
                            </td>

                            <td>
                              {
                                item.gstRate
                              }
                              %
                            </td>

                            <td>
                              {formatCurrency(
                                item.amount
                              )}
                            </td>

                          </tr>
                        )
                      )}

                    </tbody>

                  </table>

                </div>

              </div>

              {viewPurchase.additionalCharges &&
                viewPurchase.additionalCharges.length > 0 && (
                  <div className="purchases-view-items">

                    <h3>
                      Additional Charges
                    </h3>

                    <div className="purchases-table-wrap">

                      <table className="purchases-items-table">

                        <thead>

                          <tr>

                            <th>
                              Charge
                            </th>

                            <th>
                              HSN / SAC
                            </th>

                            <th>
                              GST
                            </th>

                            <th>Amount</th>

                          </tr>

                        </thead>

                        <tbody>

                          {viewPurchase.additionalCharges.map(
                            (charge, index) => (
                              <tr
                                key={`${charge.name}-${index}`}
                              >

                                <td>
                                  <strong>
                                    {charge.name}
                                  </strong>
                                </td>

                                <td>
                                  {charge.hsnCode || "—"}
                                </td>

                                <td>
                                  {charge.taxTreatment === "non_taxable" ? "No GST" : `${Number(charge.gstRate || 0)}%`}
                                </td>

                                <td>
                                  {formatCurrency(
                                    charge.amount
                                  )}
                                </td>

                              </tr>
                            )
                          )}

                        </tbody>

                      </table>

                    </div>

                  </div>
                )}

              <div className="purchases-view-summary">

                <div>

                  <span>
                    Taxable Amount
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.taxableAmount
                    )}
                  </strong>

                </div>

                <div>

                  <span>
                    CGST
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.cgst
                    )}
                  </strong>

                </div>

                <div>

                  <span>
                    SGST
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.sgst
                    )}
                  </strong>

                </div>

                <div>

                  <span>
                    Total GST
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.totalTax
                    )}
                  </strong>

                </div>

                <div>
                  <span>Amount Before Round-off</span>
                  <strong>{formatCurrency(viewPurchase.beforeRoundOff ?? (viewPurchase.grandTotal - (viewPurchase.roundOff || 0)))}</strong>
                </div>
                {(viewPurchase.igst || 0) > 0 && <div><span>IGST</span><strong>{formatCurrency(viewPurchase.igst)}</strong></div>}

                <div>

                  <span>
                    Round Off
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.roundOff
                    )}
                  </strong>

                </div>

                <div>

                  <span>
                    Grand Total
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.grandTotal
                    )}
                  </strong>

                </div>

                <div>

                  <span>
                    Paid
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.paidAmount
                    )}
                  </strong>

                </div>

                <div>

                  <span>
                    Credit Used
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.creditUsed
                    )}
                  </strong>

                </div>

                <div>

                  <span>
                    Balance
                  </span>

                  <strong>
                    {formatCurrency(
                      viewPurchase.balanceAmount
                    )}
                  </strong>

                </div>

              </div>

              <PurchasePaymentHistory payments={viewPurchase.payments} adjustments={viewPurchase.settlementAdjustments} />
              {viewPurchase.notes && (
                <div className="purchases-view-notes">

                  <strong>
                    Notes
                  </strong>

                  <p>
                    {
                      viewPurchase.notes
                    }
                  </p>

                </div>
              )}

              {viewPurchase.billFileUrl && (
                <div style={{ marginTop: "1rem" }}>
                  <a
                    href={getBillFileUrl(viewPurchase.billFileUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ocr-view-original-link"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 13,
                      padding: "8px 14px",
                      borderRadius: 6,
                      background: "rgba(99, 102, 241, 0.1)",
                      color: "#6366f1",
                      border: "1px solid rgba(99, 102, 241, 0.25)",
                      textDecoration: "none",
                      fontWeight: 500,
                    }}
                  >
                    <ExternalLink size={14} /> View Attached Bill ({viewPurchase.billOriginalName || "PDF / Image"})
                  </a>
                </div>
              )}

            </div>

          </div>

        </div>
      )}

      {paymentPurchase && <PurchasePayments purchase={paymentPurchase} onClose={() => setPaymentPurchase(null)} onRecorded={paymentRecorded} />}

      {/* OCR PURCHASE SCAN & REVIEW MODAL */}
      <OcrPurchaseModal
        isOpen={showOcrModal}
        onClose={() => setShowOcrModal(false)}
        onSuccess={(msg) => {
          setSuccess(msg);
          fetchData();
        }}
        suppliers={suppliers}
        products={products}
      />

    </main>
  );
}
