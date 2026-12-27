"use client";

import { purchaseTotals, purchaseMoneyInput, purchaseLineAmounts } from "@/lib/purchaseMath.mjs";
import React, { useState, useRef, useEffect } from "react";
import {
  Upload,
  FileText,
  AlertCircle,
  CheckCircle2,
  X,
  ScanText,
  ArrowLeft,
  Plus,
  Trash2,
  RefreshCw,
  Building2,
  Calendar,
  Sparkles,
  ExternalLink,
  Truck,
} from "lucide-react";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/api";

const BACKEND_BASE = API_URL.replace(/\/api\/?$/, "");

export function getBillFileUrl(pathOrUrl?: string): string {
  if (!pathOrUrl) return "";
  if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
    return pathOrUrl;
  }
  const cleanPath = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
  return `${BACKEND_BASE}${cleanPath}`;
}

export type Supplier = {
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

export type Product = {
  _id: string;
  name: string;
  category?: string;
  price?: number;
  stock: number;
  unit?: string;
  purchaseUnit?: string;
  purchaseConversionFactor?: number;
  reorderLevel?: number;
  supplier?: string;
  gstRate?: number;
  hsnCode?: string;
};

export type ReviewItem = {
  id: string;
  name: string;
  verifyLink?: boolean;
  isNewProduct: boolean;
  selectedProductId: string;
  hsnCode: string;
  quantity: number | "";
  unit: string;
  rate: number | "";
  gstRate: number | "";
  discountPercent: number | "";
  amount: number | "";
  category: string;
  sellingPrice: number;
  matchedProduct?: Product | null;
};

type ReviewCharge = {
  id: string;
  name: string;
  hsnCode: string;
  gstRate: number;
  amount: number;
  needsReview: boolean;
};

const referenceFields = {
  taxableAmount: "Taxable subtotal", cgst: "CGST", sgst: "SGST", igst: "IGST", grandTotal: "Final payable",
};
type ReferenceKey = keyof typeof referenceFields;
type ExtractedTotals = Record<ReferenceKey, string>;

const lineFields = {
  gstRate: "GST %", quantity: "Quantity", rate: "Unit rate (₹)", discountPercent: "Disc. %", amount: "Amount (₹)",
};
type LineField = keyof typeof lineFields;

function lineIssue(item: ReviewItem) {
  if (!item.name.trim()) return "Enter a description";
  if (item.verifyLink) return "Choose a product link or create new";
  if (!item.unit.trim()) return "Verify unit";
  for (const key of Object.keys(lineFields) as LineField[]) {
    const value = item[key];
    if (value === "" || !Number.isFinite(value) || value < 0 ||
        (key === "quantity" && !value) || ((key === "discountPercent" || key === "gstRate") && value > 100)) {
      return "Verify " + lineFields[key];
    }
  }
  const calculated = purchaseLineAmounts(Number(item.quantity), Number(item.rate), Number(item.discountPercent));
  return item.amount === calculated.amount ? "" : `Check printed amount · calculated ₹${calculated.amount.toFixed(2)}`;
}

type OcrProductMatch = {
  matchMethod?: string;
  status?: "EXISTING" | "NEW";
  matchedProduct?: Product | null;
  name?: string;
  hsnCode?: string;
  quantity?: number;
  unit?: string;
  discountPercent?: number;
  rate?: number;
  gstRate?: number;
  amount?: number;
};

type OcrAdditionalCharge = {
  name?: string;
  hsnCode?: string;
  gstRate?: number;
  amount?: number;
};

type SupplierPayload =
  | {
      _id: string;
      isNew: false;
    }
  | {
      isNew: true;
      name: string;
      phone: string;
      gstin: string;
      address: string;
    };

interface OcrPurchaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
  suppliers: Supplier[];
  products: Product[];
}

export default function OcrPurchaseModal({
  isOpen,
  onClose,
  onSuccess,
  suppliers,
  products,
}: OcrPurchaseModalProps) {
  // Step: "upload" | "review"
  const [step, setStep] = useState<"upload" | "review">("upload");

  // File states
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Scanning states
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState("");
  const [scanError, setScanError] = useState("");

  // Server uploaded file metadata
  const [uploadedFileInfo, setUploadedFileInfo] = useState<{
    filename: string;
    originalName: string;
    mimetype: string;
    size: number;
    url: string;
  } | null>(null);

  // Review states - Supplier
  const [supplierMatchMethod, setSupplierMatchMethod] = useState("");
  const [supplierChoice, setSupplierChoice] = useState<
    "choose_existing" | "create_new"
  >("create_new");
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [supplierGstin, setSupplierGstin] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [supplierAddress, setSupplierAddress] = useState("");

  // Review states - Invoice Metadata
  const [billNumber, setBillNumber] = useState("");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");

  // Review states - Items
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [additionalCharges, setAdditionalCharges] = useState<ReviewCharge[]>(
    []
  );
  const [extractedTotals, setExtractedTotals] =
    useState<ExtractedTotals | null>(null);

  // Review states - Payment & RoundOff
  const [rawText, setRawText] = useState("");
  const [roundOff, setRoundOff] = useState("0");
  const [paidAmount, setPaidAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<
    "cash" | "upi" | "bank" | "card"
  >("cash");
  const [paymentReference, setPaymentReference] = useState("");

  // Confirmation state
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");

  // Reset all states
  const resetAll = () => {
    setStep("upload");
    setSelectedFile(null);
    if (filePreview) {
      URL.revokeObjectURL(filePreview);
    }
    setFilePreview(null);
    setIsDragOver(false);
    setScanning(false);
    setScanProgress("");
    setScanError("");
    setUploadedFileInfo(null);

    setSupplierMatchMethod("");
    setSupplierChoice("create_new");
    setSelectedSupplierId("");
    setSupplierName("");
    setSupplierGstin("");
    setSupplierPhone("");
    setSupplierAddress("");

    setBillNumber("");
    setPurchaseDate("");
    setDueDate("");
    setNotes("");
    setItems([]);
    setAdditionalCharges([]);
    setRawText("");
    setExtractedTotals(null);
    setRoundOff("0");
    setPaidAmount("");
    setPaymentMethod("cash");
    setPaymentReference("");
    setConfirming(false);
    setConfirmError("");
  };

  useEffect(() => {
    if (!isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      resetAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Handle file selection
  const handleFileChange = (file: File) => {
    setScanError("");
    const allowed = [
      "image/jpeg",
      "image/jpg",
      "image/png",
      "image/webp",
      "application/pdf",
    ];

    if (!allowed.includes(file.type)) {
      setScanError(
        "Unsupported file type. Please upload a JPEG, PNG, WEBP, or PDF invoice."
      );
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setScanError("File size exceeds 10MB limit. Please upload a smaller file.");
      return;
    }

    setSelectedFile(file);
    if (file.type.startsWith("image/")) {
      const url = URL.createObjectURL(file);
      setFilePreview(url);
    } else {
      setFilePreview(null);
    }
  };

  // Drag and drop handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileChange(e.dataTransfer.files[0]);
    }
  };

  // Run OCR
  const handleStartOcr = async () => {
    if (!selectedFile) {
      setScanError("Please select an invoice file first.");
      return;
    }

    try {
      setScanning(true);
      setScanError("");
      setScanProgress("Uploading invoice...");

      const token = localStorage.getItem("token");
      if (!token) {
        throw new Error("Authentication token not found. Please log in.");
      }

      const formData = new FormData();
      formData.append("bill", selectedFile);

      setScanProgress("Scanning document with OCR engine...");

      const res = await fetch(`${API_URL}/purchases/ocr`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(
          data.message || "OCR scanning failed. Please retry with a clearer image."
        );
      }

      setScanProgress("Matching supplier and products...");

      // Set uploaded file info
      setUploadedFileInfo(data.file);

      // Populate Supplier
      const extSupplier = data.extracted?.supplier || {};
      const supMatch = data.supplierMatch;

      if (supMatch && supMatch.status === "EXISTING" && supMatch.matchedSupplier) {
        setSupplierMatchMethod(supMatch.matchMethod || "Auto Matched");
        setSupplierChoice("choose_existing");
        setSelectedSupplierId(supMatch.matchMethod === "FUZZY_NAME" ? "" : supMatch.matchedSupplier._id);
        setSupplierName(supMatch.matchedSupplier.name || extSupplier.name || "");
        setSupplierGstin(
          supMatch.matchedSupplier.gstNumber || extSupplier.gstin || ""
        );
        setSupplierPhone(
          supMatch.matchedSupplier.phone || extSupplier.phone || ""
        );
        setSupplierAddress(
          supMatch.matchedSupplier.address || extSupplier.address || ""
        );
      } else {
        setSupplierMatchMethod("");
        setSupplierChoice("create_new");
        setSelectedSupplierId("");
        setSupplierName(extSupplier.name || "");
        setSupplierGstin(extSupplier.gstin || "");
        setSupplierPhone(extSupplier.phone || "");
        setSupplierAddress(extSupplier.address || "");
      }

      // Populate Invoice metadata
      setBillNumber(data.extracted?.invoiceNumber || "");
      setPurchaseDate(data.extracted?.invoiceDate || "");
      setDueDate("");
      setNotes("");
      const extracted = data.extracted || {};
      const extractedCgst = Number(extracted.cgst || 0);
      const extractedSgst = Number(extracted.sgst || 0);
      const extractedIgst = Number(extracted.igst || 0);
      const extractedRoundOff = Number(extracted.roundOff || 0);

      setRawText(data.rawText || "");
      setExtractedTotals({
        taxableAmount: extracted.hasPrintedSubtotal === false ? "" : String(extracted.subtotal || ""),
        cgst: String(extractedCgst || ""), sgst: String(extractedSgst || ""), igst: String(extractedIgst || ""),
        grandTotal: extracted.hasPrintedTotal === false ? "" : String(extracted.total || ""),
      });
      setRoundOff(String(extractedRoundOff || 0));

      // Populate Items
      const rawItems = Array.isArray(data.matchedItems) && data.matchedItems.length
        ? data.matchedItems
        : Array.isArray(data.extracted?.items)
        ? data.extracted.items
        : [];

      const reviewItems: ReviewItem[] = rawItems.map(
        (item: OcrProductMatch, idx: number) => {
          const isMatched = item.status === "EXISTING" && item.matchedProduct;
          const matchedProd = isMatched ? item.matchedProduct : null;
          return {
            id: `item-${Date.now()}-${idx}`,
            name: item.name || "",
            verifyLink: item.matchMethod === "FUZZY_NAME",
            isNewProduct: !isMatched,
            selectedProductId: matchedProd?._id || "",
            hsnCode: item.hsnCode || "",
            quantity: item.quantity ?? "",
            unit: item.unit || "",
            rate: item.rate ?? "",
            gstRate: item.gstRate ?? "",
            discountPercent: item.discountPercent ?? 0,
            amount: item.amount ?? "",
            category: matchedProd?.category || "General",
            sellingPrice: matchedProd?.price || 0,
            matchedProduct: matchedProd,
          };
        }
      );

      // If no items were extracted, seed at least one empty item for user
      if (reviewItems.length === 0) {
        reviewItems.push({
          id: `item-${Date.now()}-0`,
          name: "",
          isNewProduct: true,
          selectedProductId: "",
          hsnCode: "",
          quantity: "", unit: "", rate: "", discountPercent: 0, gstRate: "", amount: "",
          category: "General", sellingPrice: 0,
          matchedProduct: null,
        });
      }

      setItems(reviewItems);

      const rawCharges = Array.isArray(data.extracted?.additionalCharges)
        ? data.extracted.additionalCharges
        : [];
      setAdditionalCharges(
        rawCharges.map((charge: OcrAdditionalCharge, idx: number) => ({
          id: `charge-${Date.now()}-${idx}`,
          name: charge.name || "",
          hsnCode: charge.hsnCode || "",
          gstRate: charge.gstRate ?? NaN,
          amount: charge.amount ?? NaN,
          needsReview: !charge.name || Number(charge.amount) <= 0,
        }))
      );
      setStep("review");
    } catch (err: unknown) {
      console.error(err);
      setScanError(
        err instanceof Error
          ? err.message
          : "Failed to process bill. Please try again."
      );
    } finally {
      setScanning(false);
      setScanProgress("");
    }
  };

  const numRoundOff = purchaseMoneyInput(roundOff);
  const totals = purchaseTotals(
    items.map(item => ({
      quantity: Number(item.quantity), rate: Number(item.rate),
      gstRate: Number(item.gstRate), discountPercent: Number(item.discountPercent),
    })),
    additionalCharges.map(charge => ({ ...charge, taxTreatment: "taxable" })),
    Number(extractedTotals?.igst) > 0 ? "inter" : "intra", numRoundOff ?? 0
  );
  const { itemSubtotal: itemsSubtotal, taxableCharges: chargesSubtotal, taxableAmount,
    cgst, sgst, igst, totalTax, beforeRoundOff, grandTotal } = totals;
  const totalValidationWarnings: string[] = [];
  if (items.some(lineIssue)) totalValidationWarnings.push("Verify highlighted lines against the bill.");
  if (additionalCharges.some(charge => !charge.name.trim() || !(charge.amount > 0) ||
      purchaseMoneyInput(charge.amount) == null || !Number.isFinite(charge.gstRate) || charge.gstRate < 0 || charge.gstRate > 100)) {
    totalValidationWarnings.push("Verify additional charges and GST.");
  }
  if (numRoundOff == null) totalValidationWarnings.push("Enter a signed round-off with up to two decimals.");
  if (extractedTotals) {
    for (const key of Object.keys(referenceFields) as ReferenceKey[]) {
      if (!extractedTotals[key] && key !== "grandTotal") continue;
      const printed = purchaseMoneyInput(extractedTotals[key]);
      if (printed == null || printed < 0 || (key === "grandTotal" && !printed)) {
        totalValidationWarnings.push(`Verify ${referenceFields[key]} in Printed totals.`);
      } else if (printed !== totals[key]) {
        totalValidationWarnings.push(`${referenceFields[key]} differs by ₹${Math.abs(totals[key] - printed).toFixed(2)}. Check Printed totals.`);
      }
    }
  }

  // Keep the printed amount independent so a misread rate cannot hide a discrepancy.
  const updateItem = (id: string, updates: Partial<ReviewItem>) => {
    setItems(current => current.map(item => item.id === id ? { ...item, ...updates } : item));
  };

  // Add blank item
  const addNewItem = () => {
    setItems((current) => [
      ...current,
      {
        id: `item-${Date.now()}-${current.length}`,
        name: "",
        isNewProduct: true,
        selectedProductId: "",
        hsnCode: "",
        quantity: "", unit: "", rate: "", discountPercent: 0, gstRate: "", amount: "",
        category: "General", sellingPrice: 0,
        matchedProduct: null,
      },
    ]);
  };

  // Remove item
  const removeItem = (id: string) => {
    if (items.length <= 1) return;
    setItems((current) => current.filter((item) => item.id !== id));
  };

  const updateCharge = (id: string, updates: Partial<ReviewCharge>) => {
    setAdditionalCharges((current) =>
      current.map((charge) => {
        if (charge.id !== id) return charge;
        const updated = { ...charge, ...updates };
        updated.needsReview =
          !updated.name.trim() || Number(updated.amount || 0) <= 0;
        return updated;
      })
    );
  };

  const removeCharge = (id: string) => {
    setAdditionalCharges((current) =>
      current.filter((charge) => charge.id !== id)
    );
  };

  const addNewCharge = () => {
    setAdditionalCharges((current) => [
      ...current,
      {
        id: `charge-${Date.now()}-${current.length}`,
        name: "",
        hsnCode: "",
        gstRate: NaN,
        amount: NaN,
        needsReview: true,
      },
    ]);
  };

  // Confirm Purchase
  const handleConfirmPurchase = async () => {
    try {
      setConfirming(true);
      setConfirmError("");

      const token = localStorage.getItem("token");
      if (!token) {
        throw new Error("Authentication token not found. Please log in.");
      }

      // Validations
      if (!billNumber.trim()) {
        throw new Error("Invoice / Bill number is required.");
      }

      if (!purchaseDate) {
        throw new Error("Purchase date is required.");
      }

      // Supplier validation
      let supplierPayload: SupplierPayload | null = null;

      if (supplierChoice === "choose_existing") {
        if (!selectedSupplierId) {
          throw new Error("Please select an existing supplier.");
        }
        supplierPayload = { _id: selectedSupplierId, isNew: false };
      } else {
        // Create new
        if (!supplierName.trim()) {
          throw new Error("Supplier name is required.");
        }
        supplierPayload = {
          isNew: true,
          name: supplierName.trim(),
          phone: supplierPhone.trim() || "N/A",
          gstin: supplierGstin.trim(),
          address: supplierAddress.trim(),
        };
      }

      // Items validation
      if (items.length === 0) {
        throw new Error("Purchase must have at least one item.");
      }

      for (const item of items) {
        if (!item.name || !item.name.trim()) {
          throw new Error("Every item must have a product name.");
        }
        if (Number(item.quantity) <= 0) {
          throw new Error(`Quantity for "${item.name}" must be greater than zero.`);
        }
        if (Number(item.rate) < 0) {
          throw new Error(`Rate for "${item.name}" cannot be negative.`);
        }
      }

      for (const charge of additionalCharges) {
        if (!charge.name.trim()) {
          throw new Error("Every additional charge must have a name.");
        }
        if (Number(charge.amount) <= 0) {
          throw new Error(
            `Amount for "${charge.name}" must be greater than zero.`
          );
        }
      }

      if (totalValidationWarnings.length > 0) {
        throw new Error(
          "The reviewed totals do not match the extracted invoice totals. Please correct the line items, charges, or round off before confirming."
        );
      }

      const numPaid = purchaseMoneyInput(paidAmount || 0);
      if (numPaid == null || numPaid < 0) throw new Error("Enter a valid payment amount.");
      if (numPaid > grandTotal) {
        throw new Error("Paid amount cannot exceed the grand total.");
      }

      const payments =
        numPaid > 0
          ? [
              {
                amount: numPaid,
                method: paymentMethod,
                reference: paymentReference.trim(),
              },
            ]
          : [];

      const payload = {
        supplier: supplierPayload,
        billNumber: billNumber.trim(),
        purchaseDate,
        items: items.map((item) => ({
          isNew: item.isNewProduct,
          product: item.isNewProduct ? undefined : item.selectedProductId,
          productName: item.name.trim(),
          name: item.name.trim(),
          category: item.category || "General",
          price: item.sellingPrice || undefined,
          purchaseUnit: item.unit.trim(),
          conversionFactor: item.matchedProduct?.purchaseUnit?.toLowerCase() === item.unit.trim().toLowerCase()
            ? item.matchedProduct.purchaseConversionFactor : undefined,
          quantity: Number(item.quantity),
          rate: Number(item.rate),
          discountPercent: Number(item.discountPercent),
          discountAmount: purchaseLineAmounts(Number(item.quantity), Number(item.rate), Number(item.discountPercent)).discountAmount,
          gstRate: Number(item.gstRate),
          amount: Number(item.amount),
          hsnCode: item.hsnCode.trim(),
        })),
        additionalCharges: additionalCharges.map((charge) => ({
          name: charge.name.trim(),
          hsnCode: charge.hsnCode.trim(),
          gstRate: Number(charge.gstRate),
          amount: Number(charge.amount),
          type: "charge",
        })),
        taxableAmount,
        cgst,
        sgst,
        igst,
        totalTax,
        roundOff: numRoundOff,
        grandTotal,
        payments,
        dueDate: dueDate || undefined,
        notes: notes.trim(),
        billFileUrl: uploadedFileInfo?.url || "",
        billOriginalName: uploadedFileInfo?.originalName || "",
      };

      const res = await fetch(`${API_URL}/purchases/confirm-ocr`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.message || "Failed to confirm purchase.");
      }

      onSuccess(
        `Purchase ${billNumber.trim()} successfully confirmed and inventory stock updated!`
      );
      onClose();
    } catch (err: unknown) {
      console.error(err);
      setConfirmError(
        err instanceof Error ? err.message : "An unexpected error occurred."
      );
    } finally {
      setConfirming(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="purchases-modal-backdrop">
      <div className="purchases-modal purchases-ocr-modal">
        {/* Header */}
        <div className="purchases-modal-header">
          <div>
            <div className="purchases-eyebrow">
              <ScanText size={15} />
              OCR Purchase Automation
            </div>
            <h2>
              {step === "upload"
                ? "Scan & Upload Supplier Bill"
                : "Review & Confirm Extracted Purchase"}
            </h2>
            <p>
              {step === "upload"
                ? "Upload a supplier bill image or PDF. Our OCR engine will automatically extract invoice numbers, taxes, and items."
                : "Verify the extracted information before saving. Products and suppliers will be linked or created automatically upon confirmation."}
            </p>
          </div>
          <button
            type="button"
            className="purchases-close-btn"
            onClick={onClose}
            disabled={scanning || confirming}
          >
            <X size={19} />
          </button>
        </div>

        <div className="purchases-modal-body">
          {/* STEP 1: UPLOAD SCREEN */}
          {step === "upload" && (
            <div className="ocr-upload-container">
              {scanError && (
                <div className="purchases-alert purchases-alert-error">
                  <AlertCircle size={16} />
                  <span>{scanError}</span>
                </div>
              )}

              {/* Drag and drop zone */}
              <div
                className={`ocr-dropzone ${
                  isDragOver ? "ocr-dropzone-active" : ""
                } ${selectedFile ? "ocr-dropzone-has-file" : ""}`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  style={{ display: "none" }}
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      handleFileChange(e.target.files[0]);
                    }
                  }}
                />

                {filePreview ? (
                  <div className="ocr-preview-wrap">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={filePreview}
                      alt="Bill preview"
                      className="ocr-image-preview"
                    />
                    <div className="ocr-preview-badge">
                      <CheckCircle2 size={14} /> Ready to scan
                    </div>
                  </div>
                ) : selectedFile ? (
                  <div className="ocr-file-icon-wrap">
                    <FileText size={48} className="ocr-file-icon" />
                    <strong>{selectedFile.name}</strong>
                    <span>
                      {(selectedFile.size / 1024).toFixed(1)} KB · PDF Document
                    </span>
                  </div>
                ) : (
                  <div className="ocr-dropzone-empty">
                    <div className="ocr-icon-circle">
                      <Upload size={24} />
                    </div>
                    <h3>Drag and drop supplier invoice here</h3>
                    <p>Supports JPG, PNG, WEBP images or PDF files (up to 10MB)</p>
                    <button
                      type="button"
                      className="purchases-secondary-action ocr-browse-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                    >
                      Browse Files
                    </button>
                  </div>
                )}
              </div>

              {selectedFile && (
                <div className="ocr-selected-details">
                  <div className="ocr-file-meta">
                    <FileText size={16} />
                    <span>
                      <strong>{selectedFile.name}</strong> (
                      {(selectedFile.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>

                  <button
                    type="button"
                    className="purchases-cancel-btn ocr-change-btn"
                    onClick={() => {
                      setSelectedFile(null);
                      setFilePreview(null);
                    }}
                    disabled={scanning}
                  >
                    Change File
                  </button>
                </div>
              )}

              {/* Action Buttons */}
              <div className="ocr-upload-actions">
                <button
                  type="button"
                  className="purchases-cancel-btn"
                  onClick={onClose}
                  disabled={scanning}
                >
                  Cancel
                </button>

                <button
                  type="button"
                  className="purchases-primary-btn ocr-start-btn"
                  onClick={handleStartOcr}
                  disabled={!selectedFile || scanning}
                >
                  {scanning ? (
                    <>
                      <RefreshCw size={16} className="purchases-spin" />
                      {scanProgress || "Scanning with OCR..."}
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} />
                      Scan & Extract Bill
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: REVIEW & CONFIRM SCREEN */}
          {step === "review" && (
            <div className="ocr-review-container">
              <details className="ocr-card">
                <summary>Original OCR text</summary>
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{rawText || "No readable text"}</pre>
              </details>
              {confirmError && (
                <div className="purchases-alert purchases-alert-error">
                  <AlertCircle size={16} />
                  <span>{confirmError}</span>
                </div>
              )}

              {/* SUPPLIER CARD */}
              <div className="ocr-card">
                <div className="ocr-card-header">
                  <div className="ocr-card-title">
                    <Building2 size={16} />
                    Supplier Information
                  </div>
                  <div className="ocr-status-badges">
                    {supplierChoice === "create_new" ? (
                      <span className="ocr-badge ocr-badge-new">
                        New Supplier
                      </span>
                    ) : (
                      <span className="ocr-badge ocr-badge-existing">
                        Existing Supplier
                        {supplierMatchMethod ? ` · ${supplierMatchMethod}` : ""}
                      </span>
                    )}
                  </div>
                </div>

                <div className="ocr-supplier-selector-row">
                  <label className="ocr-radio-label">
                    <input
                      type="radio"
                      name="supplierChoice"
                      checked={supplierChoice === "create_new"}
                      onChange={() => setSupplierChoice("create_new")}
                    />
                    <span>Create New Supplier</span>
                  </label>

                  <label className="ocr-radio-label">
                    <input
                      type="radio"
                      name="supplierChoice"
                      checked={supplierChoice === "choose_existing"}
                      onChange={() => setSupplierChoice("choose_existing")}
                    />
                    <span>Link to Existing Supplier</span>
                  </label>
                </div>

                {supplierChoice === "choose_existing" ? (
                  <div className="purchases-form-grid" style={{ marginTop: 12 }}>
                    <div className="purchases-supplier-field" style={{ gridColumn: "1 / -1" }}>
                      <label>
                        <span>Select Existing Supplier *</span>
                        <select
                          value={selectedSupplierId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedSupplierId(val);
                            const found = suppliers.find((s) => s._id === val);
                            if (found) {
                              setSupplierName(found.name);
                              setSupplierGstin(found.gstNumber || "");
                              setSupplierPhone(found.phone || "");
                              setSupplierAddress(found.address || "");
                            }
                          }}
                        >
                          <option value="">Select a supplier...</option>
                          {suppliers.map((s) => (
                            <option key={s._id} value={s._id}>
                              {s.name} {s.phone ? `(${s.phone})` : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="purchases-form-grid" style={{ marginTop: 12 }}>
                    <div>
                      <label className="ocr-field-label">
                        <span>Supplier Name *</span>
                        {!supplierName && (
                          <span className="ocr-needs-review">Needs review</span>
                        )}
                        <input
                          type="text"
                          value={supplierName}
                          onChange={(e) => setSupplierName(e.target.value)}
                          placeholder="Supplier business name"
                        />
                      </label>
                    </div>

                    <div>
                      <label className="ocr-field-label">
                        <span>GSTIN / GST Number</span>
                        <input
                          type="text"
                          value={supplierGstin}
                          onChange={(e) => setSupplierGstin(e.target.value.toUpperCase())}
                          placeholder="e.g. 27AAAAA0000A1Z5"
                        />
                      </label>
                    </div>

                    <div>
                      <label className="ocr-field-label">
                        <span>Phone</span>
                        <input
                          type="text"
                          value={supplierPhone}
                          onChange={(e) => setSupplierPhone(e.target.value)}
                          placeholder="e.g. 9820012345"
                        />
                      </label>
                    </div>

                    <div>
                      <label className="ocr-field-label">
                        <span>Address</span>
                        <input
                          type="text"
                          value={supplierAddress}
                          onChange={(e) => setSupplierAddress(e.target.value)}
                          placeholder="Supplier address"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* INVOICE DETAILS CARD */}
              <div className="ocr-card">
                <div className="ocr-card-header">
                  <div className="ocr-card-title">
                    <Calendar size={16} />
                    Invoice Details
                  </div>
                  {uploadedFileInfo?.url && (
                    <a
                      href={getBillFileUrl(uploadedFileInfo.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ocr-view-original-link"
                    >
                      <ExternalLink size={13} /> View Uploaded Bill
                    </a>
                  )}
                </div>

                <div className="purchases-form-grid">
                  <div>
                    <label className="ocr-field-label">
                      <span>Invoice / Bill Number *</span>
                      {!billNumber && (
                        <span className="ocr-needs-review">Needs review</span>
                      )}
                      <input
                        type="text"
                        value={billNumber}
                        onChange={(e) => setBillNumber(e.target.value)}
                        placeholder="e.g. INV-2024-001"
                      />
                    </label>
                  </div>

                  <div>
                    <label className="ocr-field-label">
                      <span>Invoice Date *</span>
                      {!purchaseDate && (
                        <span className="ocr-needs-review">Needs review</span>
                      )}
                      <input
                        type="date"
                        value={purchaseDate}
                        onChange={(e) => setPurchaseDate(e.target.value)}
                      />
                    </label>
                  </div>

                  <div>
                    <label className="ocr-field-label">
                      <span>Due Date</span>
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                      />
                    </label>
                  </div>

                  <div>
                    <label className="ocr-field-label">
                      <span>Notes</span>
                      <input
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Optional remarks"
                      />
                    </label>
                  </div>
                </div>
              </div>

              {/* ITEMS TABLE CARD */}
              <div className="ocr-card">
                <div className="ocr-card-header">
                  <div className="ocr-card-title">
                    <FileText size={16} />
                    Invoice Items ({items.length})
                  </div>
                  <button
                    type="button"
                    className="purchases-view-btn"
                    onClick={addNewItem}
                  >
                    <Plus size={14} /> Add Line Item
                  </button>
                </div>

                <div className="ocr-table-wrap" tabIndex={0} role="region" aria-label="Invoice lines">
                  <table className="ocr-items-table ocr-review-lines">
                    <thead>
                      <tr>
                        <th>Description &amp; inventory link</th>
                        <th>HSN/SAC</th><th>GST %</th><th>Quantity</th><th>Unit</th>
                        <th>Unit rate (₹)</th><th>Disc. %</th><th>Amount (₹)</th><th aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item, index) => (
                        <tr key={item.id}>
                          <td>
                            <textarea rows={2} aria-label={`Description ${index + 1}`} className="ocr-table-input"
                              value={item.name} onChange={e => updateItem(item.id, { name: e.target.value })} />
                            <select
                              aria-label={`Link product ${index + 1}`} className="ocr-table-select"
                              value={
                                item.verifyLink ? "" : item.isNewProduct
                                  ? "__NEW__"
                                  : item.selectedProductId
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === "__NEW__") {
                                  updateItem(item.id, {
                                    isNewProduct: true,
                                    selectedProductId: "", matchedProduct: null, verifyLink: false, sellingPrice: 0,
                                  });
                                } else {
                                  const prod = products.find(
                                    (p) => p._id === val
                                  );
                                  updateItem(item.id, {
                                    isNewProduct: false,
                                    selectedProductId: val,
                                    matchedProduct: prod, verifyLink: false,
                                  });
                                }
                              }}
                            >
                              {item.verifyLink && <option value="" disabled>Verify · {item.matchedProduct?.name}</option>}
                              <option value="__NEW__">
                                ➕ Create New Product
                              </option>
                              <optgroup label="Link to Existing Product">
                                {products.map((p) => (
                                  <option key={p._id} value={p._id}>
                                    {p.name}
                                  </option>
                                ))}
                              </optgroup>
                            </select>
                            {lineIssue(item) && <span className="ocr-needs-review-badge">{lineIssue(item)}</span>}
                          </td>
                          <td>
                            <input className="ocr-table-input" aria-label={`HSN/SAC ${index + 1}`}
                              value={item.hsnCode} onChange={e => updateItem(item.id, { hsnCode: e.target.value })} />
                          </td>
                          {(["gstRate", "quantity", "unit", "rate", "discountPercent", "amount"] as const).map(field => (
                            <td key={field}>
                              {field === "unit" ? (
                                <input className="ocr-table-input" aria-label={`Unit ${index + 1}`} placeholder="Verify"
                                  aria-invalid={!item.unit.trim()} value={item.unit}
                                  onChange={e => updateItem(item.id, { unit: e.target.value })} />
                              ) : (
                                <input className="ocr-table-input" aria-label={`${lineFields[field]} ${index + 1}`}
                                  type="number" min="0" step="any" inputMode="decimal" placeholder="Verify"
                                  aria-invalid={item[field] === ""} value={item[field]}
                                  onChange={e => updateItem(item.id, { [field]: e.target.value === "" ? "" : Number(e.target.value) })} />
                              )}
                            </td>
                          ))}
                          <td>
                            <button
                              type="button"
                              className="ocr-remove-row-btn"
                              onClick={() => removeItem(item.id)}
                              disabled={items.length <= 1}
                              title="Remove item"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* ADDITIONAL CHARGES TABLE CARD */}
              <div className="ocr-card">
                <div className="ocr-card-header">
                  <div className="ocr-card-title">
                    <Truck size={16} />
                    Additional Charges ({additionalCharges.length})
                  </div>
                  <button
                    type="button"
                    className="purchases-view-btn"
                    onClick={addNewCharge}
                  >
                    <Plus size={14} /> Add Charge
                  </button>
                </div>

                {additionalCharges.length === 0 ? (
                  <div className="purchases-items-empty">
                    No freight, delivery, packing, or handling charges detected.
                  </div>
                ) : (
                  <div className="ocr-table-wrap">
                    <table className="ocr-items-table">
                      <thead>
                        <tr>
                          <th style={{ minWidth: 260 }}>Charge Name</th>
                          <th style={{ width: 120 }}>HSN / SAC</th>
                          <th style={{ width: 100 }}>GST %</th>
                          <th style={{ width: 130 }}>Amount (₹)</th>
                          <th style={{ width: 40 }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {additionalCharges.map((charge) => (
                          <tr key={charge.id}>
                            <td>
                              <div className="ocr-item-name-cell">
                                <input
                                  type="text"
                                  value={charge.name}
                                  onChange={(e) =>
                                    updateCharge(charge.id, {
                                      name: e.target.value,
                                    })
                                  }
                                  placeholder="Freight / delivery / packing charge"
                                  className="ocr-table-input"
                                />
                                {charge.needsReview && (
                                  <span className="ocr-needs-review-badge">
                                    Needs review
                                  </span>
                                )}
                              </div>
                            </td>

                            <td>
                              <input
                                type="text"
                                value={charge.hsnCode}
                                onChange={(e) =>
                                  updateCharge(charge.id, {
                                    hsnCode: e.target.value,
                                  })
                                }
                                placeholder="HSN"
                                className="ocr-table-input"
                              />
                            </td>

                            <td>
                              <input type="number" min="0" max="100" step="any" aria-label="Charge GST %"
                                value={Number.isFinite(charge.gstRate) ? charge.gstRate : ""}
                                placeholder="Verify" className="ocr-table-input"
                                onChange={e => updateCharge(charge.id, { gstRate: e.target.valueAsNumber })} />
                            </td>

                            <td>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                placeholder="Verify"
                                value={Number.isFinite(charge.amount) ? charge.amount : ""}
                                onChange={(e) =>
                                  updateCharge(charge.id, {
                                    amount: e.target.valueAsNumber,
                                  })
                                }
                                className="ocr-table-input"
                              />
                            </td>

                            <td>
                              <button
                                type="button"
                                className="ocr-remove-row-btn"
                                onClick={() => removeCharge(charge.id)}
                                title="Remove charge"
                              >
                                <Trash2 size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* SUMMARY & PAYMENT CARD */}
              <div className="ocr-card ocr-summary-card">
                <div className="ocr-summary-grid">
                  {/* Left: Optional Payment Entry */}
                  <div className="ocr-payment-column">
                    <h4>Payment Details (Optional)</h4>
                    <div className="purchases-form-grid">
                      <div>
                        <label className="ocr-field-label">
                          <span>Paid Amount (₹)</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={paidAmount}
                            onChange={(e) => setPaidAmount(e.target.value)}
                            placeholder="0.00"
                          />
                        </label>
                      </div>

                      <div>
                        <label className="ocr-field-label">
                          <span>Payment Method</span>
                          <select
                            value={paymentMethod}
                            onChange={(e) =>
                              setPaymentMethod(
                                e.target.value as "cash" | "upi" | "bank" | "card"
                              )
                            }
                          >
                            <option value="cash">Cash</option>
                            <option value="upi">UPI</option>
                            <option value="bank">Bank</option>
                            <option value="card">Card</option>
                          </select>
                        </label>
                      </div>

                      <div style={{ gridColumn: "1 / -1" }}>
                        <label className="ocr-field-label">
                          <span>Payment Reference</span>
                          <input
                            type="text"
                            value={paymentReference}
                            onChange={(e) => setPaymentReference(e.target.value)}
                            placeholder="Transaction ID / UTR"
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Right: Tax Breakdown & Total */}
                  <div className="ocr-totals-column">
                    <div className="ocr-totals-row">
                      <span>Product Subtotal:</span>
                      <strong>₹{itemsSubtotal.toFixed(2)}</strong>
                    </div>

                    <div className="ocr-totals-row">
                      <span>Additional Charges:</span>
                      <strong>₹{chargesSubtotal.toFixed(2)}</strong>
                    </div>

                    <div className="ocr-totals-row">
                      <span>Taxable Subtotal:</span>
                      <strong>₹{taxableAmount.toFixed(2)}</strong>
                    </div>

                    <div className="ocr-totals-row">
                      <span>CGST:</span>
                      <strong>₹{cgst.toFixed(2)}</strong>
                    </div>

                    <div className="ocr-totals-row">
                      <span>SGST:</span>
                      <strong>₹{sgst.toFixed(2)}</strong>
                    </div>

                    <div className="ocr-totals-row">
                      <span>IGST:</span><strong>₹{igst.toFixed(2)}</strong>
                    </div>
                    <div className="ocr-totals-row">
                      <span>Total GST:</span>
                      <strong>₹{totalTax.toFixed(2)}</strong>
                    </div>

                    <div className="ocr-totals-row">
                      <span>Before round-off</span><strong>₹{beforeRoundOff.toFixed(2)}</strong>
                    </div>
                    <div className="ocr-totals-row">
                      <span>Round Off:</span>
                      <input
                        type="number"
                        step="0.01"
                        aria-label="Round off"
                        value={roundOff}
                        onChange={(e) => setRoundOff(e.target.value)}
                        className="ocr-roundoff-input"
                      />
                    </div>

                    <div className="ocr-totals-row ocr-grand-total-row">
                      <span>Grand Total:</span>
                      <span className="ocr-grand-total-value">
                        ₹{grandTotal.toFixed(2)}
                      </span>
                    </div>

                    {Number(paidAmount) > 0 && (
                      <div className="ocr-totals-row ocr-balance-row">
                        <span>Balance Due:</span>
                        <strong>
                          ₹{Math.max(0, grandTotal - Number(paidAmount)).toFixed(2)}
                        </strong>
                      </div>
                    )}

                    {extractedTotals && <details className="ocr-references" open={totalValidationWarnings.length > 0}>
                      <summary>Printed totals · check against uploaded bill</summary>
                      {(Object.keys(referenceFields) as ReferenceKey[]).map(key => (
                        <label key={key} className="ocr-totals-row">
                          {referenceFields[key]}
                          <input type="number" min="0" step="0.01" className="ocr-roundoff-input"
                            placeholder={key === "grandTotal" ? "Required" : "Optional"}
                            value={extractedTotals[key]}
                            onChange={e => setExtractedTotals({ ...extractedTotals, [key]: e.target.value })} />
                        </label>
                      ))}
                    </details>}
                    {totalValidationWarnings.length > 0 && (
                      <div className="purchases-alert purchases-alert-error">
                        <AlertCircle size={16} />
                        <span>{totalValidationWarnings.join(" ")}</span>
                      </div>
                    )}

                    {totalValidationWarnings.length === 0 &&
                      Number(extractedTotals?.grandTotal) > 0 && (
                        <div className="purchases-alert purchases-alert-success">
                          <CheckCircle2 size={16} />
                          <span>
                            Printed totals match the reviewed purchase lines.
                          </span>
                        </div>
                      )}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="ocr-review-actions">
                <button
                  type="button"
                  className="purchases-cancel-btn"
                  onClick={() => setStep("upload")}
                  disabled={confirming}
                >
                  <ArrowLeft size={16} /> Back / Rescan
                </button>

                <div className="ocr-review-actions-right">
                  <button
                    type="button"
                    className="purchases-cancel-btn"
                    onClick={onClose}
                    disabled={confirming}
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    className="purchases-primary-btn"
                    onClick={handleConfirmPurchase}
                    disabled={confirming || totalValidationWarnings.length > 0}
                  >
                    {confirming ? (
                      <>
                        <RefreshCw size={16} className="purchases-spin" />
                        Creating Purchase & Updating Inventory...
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={16} />
                        Confirm & Add Purchase
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
