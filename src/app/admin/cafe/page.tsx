"use client";

import { ChangeEvent, DragEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import AdminNav from "@/components/AdminNav";
import MenuImportDialog from "@/components/MenuImportDialog";
import type { FoodCategory, FoodProduct, FoodStation, ItemType } from "@/lib/foodMenu";
import { formatPrice, ITEM_TYPE_LABELS, ITEM_TYPES, vegSymbol } from "@/lib/foodMenu";
import { MAX_UPLOAD_BYTES } from "@/lib/imageUpload";

type VariantDraft = { id?: string; name: string; price: string };
type ProductDraft = {
  categoryId: number;
  /** 0 = no station */
  stationId: number;
  name: string;
  description: string;
  imageUrl: string;
  tag: string;
  itemType: ItemType;
  isVeg: boolean | null;
  isAvailable: boolean;
  sortOrder: number;
  variants: VariantDraft[];
};

function newProduct(categoryId = 0, stationId = 0): ProductDraft {
  return {
    categoryId,
    stationId,
    name: "",
    description: "",
    imageUrl: "",
    tag: "",
    itemType: "veg",
    isVeg: true,
    isAvailable: true,
    sortOrder: 0,
    variants: [{ name: "Regular", price: "" }],
  };
}

type Tab = "products" | "categories" | "stations";

/** The small veg / non-veg symbol, or nothing for a dessert or beverage without one. */
function VegDot({ isVeg }: { isVeg: boolean | null }) {
  if (isVeg === null) return null;
  return (
    <span className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border bg-white ${isVeg ? "border-emerald-600" : "border-red-600"}`} title={isVeg ? "Vegetarian" : "Non-vegetarian"}>
      <span className={`h-1.5 w-1.5 rounded-full ${isVeg ? "bg-emerald-600" : "bg-red-600"}`} />
    </span>
  );
}

function priceToPaise(value: string) {
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [rupees, paise = ""] = trimmed.split(".");
  const amount = Number(rupees) * 100 + Number(paise.padEnd(2, "0"));
  return Number.isSafeInteger(amount) && amount >= 100 && amount <= 100000000 ? amount : null;
}

export default function CafeMenuPage() {
  const [categories, setCategories] = useState<FoodCategory[]>([]);
  const [products, setProducts] = useState<FoodProduct[]>([]);
  const [stations, setStations] = useState<FoodStation[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Category form state
  const [categoryName, setCategoryName] = useState("");
  const [categoryOrder, setCategoryOrder] = useState(0);
  const [editingCategoryId, setEditingCategoryId] = useState<number | null>(null);

  // Station form state
  const [stationName, setStationName] = useState("");
  const [stationOrder, setStationOrder] = useState(0);
  const [editingStationId, setEditingStationId] = useState<number | null>(null);
  const [showImport, setShowImport] = useState(false);

  // Product form state
  const [product, setProduct] = useState<ProductDraft>(newProduct());
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>("products");
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<number | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Product Image Upload states
  const [uploadingProductImage, setUploadingProductImage] = useState(false);
  const [dragActiveProductImage, setDragActiveProductImage] = useState(false);
  const fileInputProductRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/food-menu/categories", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load menu");
      setCategories(data.categories || []);
      setProducts(data.products || []);
      setStations(data.stations || []);
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Unable to load menu",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  // Load data on mount.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const resetCategory = () => {
    setEditingCategoryId(null);
    setCategoryName("");
    setCategoryOrder(0);
  };

  const resetProduct = () => {
    setEditingProductId(null);
    setProduct(newProduct(categories[0]?.id || 0, stations[0]?.id || 0));
    setDragActiveProductImage(false);
  };

  const resetStation = () => {
    setEditingStationId(null);
    setStationName("");
    setStationOrder(0);
  };

  // Upload menu product image handler
  async function handleProductImageUpload(file: File) {
    if (!file.type.startsWith("image/")) {
      setMessage({ type: "error", text: "Please select an image file (PNG, JPG, WebP, AVIF)." });
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setMessage({ type: "error", text: "The image is larger than 4 MB. Please choose a smaller one." });
      return;
    }

    setUploadingProductImage(true);
    setMessage(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("folder", "menu");

      const response = await fetch("/api/admin/upload", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to upload menu item image.");
      }

      setProduct((prev) => ({ ...prev, imageUrl: data.url }));
      setMessage({ type: "success", text: "Menu item image uploaded successfully." });
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Failed to upload menu item image.",
      });
    } finally {
      setUploadingProductImage(false);
    }
  }

  const onProductFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleProductImageUpload(file);
    }
    e.target.value = "";
  };

  const onProductDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActiveProductImage(true);
  };

  const onProductDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActiveProductImage(false);
  };

  const onProductDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActiveProductImage(false);

    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleProductImageUpload(file);
    }
  };

  const saveCategory = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editingCategoryId
        ? `/api/admin/food-menu/categories/${editingCategoryId}`
        : "/api/admin/food-menu/categories";

      const response = await fetch(url, {
        method: editingCategoryId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: categoryName.trim(), sortOrder: Number(categoryOrder) }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save category");

      resetCategory();
      await refresh();
      setMessage({ type: "success", text: editingCategoryId ? "Category updated successfully." : "Category created successfully." });
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Unable to save category",
      });
    } finally {
      setSaving(false);
    }
  };

  const saveStation = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const response = await fetch(editingStationId ? `/api/admin/food-menu/stations/${editingStationId}` : "/api/admin/food-menu/stations", {
        method: editingStationId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: stationName.trim(), sortOrder: Number(stationOrder) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save station");
      resetStation();
      await refresh();
      setMessage({ type: "success", text: editingStationId ? "Station updated." : "Station created. Choose its printer in Printer settings on each cafe screen." });
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to save station" });
    } finally {
      setSaving(false);
    }
  };

  const deleteStation = async (station: FoodStation) => {
    if (!confirm(`Delete the "${station.name}" station?`)) return;
    try {
      const response = await fetch(`/api/admin/food-menu/stations/${station.id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to delete station");
      await refresh();
      setMessage({ type: "success", text: "Station deleted." });
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to delete station" });
    }
  };

  const deleteCategory = async (category: FoodCategory) => {
    if (!confirm(`Delete the "${category.name}" category? Products under it may be affected.`)) return;
    try {
      const response = await fetch(`/api/admin/food-menu/categories/${category.id}`, {
        method: "DELETE",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to delete category");
      await refresh();
      setMessage({ type: "success", text: "Category deleted." });
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Unable to delete category",
      });
    }
  };

  const saveProduct = async (e: FormEvent) => {
    e.preventDefault();
    const variants = product.variants.map((v) => ({
      id: v.id,
      name: v.name.trim(),
      pricePaise: priceToPaise(v.price),
    }));

    if (variants.some((v) => v.pricePaise === null)) {
      setMessage({
        type: "error",
        text: "Please enter a valid price (at least ₹1) for each product variant.",
      });
      return;
    }

    setSaving(true);
    try {
      const url = editingProductId
        ? `/api/admin/food-menu/products/${editingProductId}`
        : "/api/admin/food-menu/products";

      const response = await fetch(url, {
        method: editingProductId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...product, stationId: product.stationId || null, variants }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save product");

      resetProduct();
      await refresh();
      setMessage({ type: "success", text: editingProductId ? "Product updated successfully." : "Product added to cafe menu." });
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Unable to save product",
      });
    } finally {
      setSaving(false);
    }
  };

  const deleteProduct = async (item: FoodProduct) => {
    if (!confirm(`Delete "${item.name}" from the menu?`)) return;
    try {
      const response = await fetch(`/api/admin/food-menu/products/${item.id}`, {
        method: "DELETE",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to delete product");
      await refresh();
      setMessage({ type: "success", text: "Product removed from menu." });
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Unable to delete product",
      });
    }
  };

  const editProduct = (item: FoodProduct) => {
    setEditingProductId(item.id);
    setProduct({
      categoryId: item.categoryId,
      stationId: item.stationId ?? 0,
      name: item.name,
      description: item.description || "",
      imageUrl: item.imageUrl || "",
      tag: item.tag || "",
      itemType: item.itemType,
      isVeg: item.isVeg,
      isAvailable: item.isAvailable,
      sortOrder: item.sortOrder,
      variants: item.variants.map((v) => ({
        id: v.id,
        name: v.name,
        price: v.pricePaise === null ? "" : (v.pricePaise / 100).toFixed(2),
      })),
    });
    setActiveTab("products");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const updateVariant = (index: number, field: "name" | "price", value: string) => {
    setProduct((current) => ({
      ...current,
      variants: current.variants.map((v, i) => (i === index ? { ...v, [field]: value } : v)),
    }));
  };

  const filteredProducts = products.filter((item) => {
    const matchesCat = selectedCategoryFilter === "all" || item.categoryId === selectedCategoryFilter;
    const matchesSearch =
      !searchQuery.trim() ||
      item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.tag?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      stations.find((station) => station.id === item.stationId)?.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesSearch;
  });

  return (
    <main className="min-h-screen bg-[#eef1f5] text-[#1a2433] lg:pl-60">
      <AdminNav title="Menu & Products" />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Top Header */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold text-[#1a2433] sm:text-2xl">
              Cafe Menu Catalog
            </h1>
            <p className="mt-0.5 text-sm text-[#64748b]">
              Items, prices, categories, and the kitchen stations that make them
            </p>
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[#c9d2de] bg-white px-3 text-xs font-semibold text-[#1a2433] shadow-sm hover:border-[#1f5fbf]"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              Import from POS export (CSV)
            </button>
          </div>

          {/* Action Tabs */}
          <div className="flex w-full sm:w-auto items-center gap-2 rounded-lg border border-[#dde3ea] bg-white p-1.5 shadow-sm">
            <button
              type="button"
              onClick={() => setActiveTab("products")}
              className={`flex flex-1 sm:flex-none items-center justify-center gap-2 rounded-md px-4 py-2 text-xs font-bold transition ${
                activeTab === "products"
                  ? "bg-[#1f5fbf] hover:bg-[#174a96] text-white shadow-sm"
                  : "text-[#4a5568] hover:text-[#1a2433]"
              }`}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" />
                <path d="M15 2v19" />
                <path d="M6 2v7a3 3 0 0 0 6 0V2" />
                <path d="M9 2v19" />
              </svg>
              <span>Products ({products.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("categories")}
              className={`flex flex-1 sm:flex-none items-center justify-center gap-2 rounded-md px-4 py-2 text-xs font-bold transition ${
                activeTab === "categories"
                  ? "bg-[#1f5fbf] hover:bg-[#174a96] text-white shadow-sm"
                  : "text-[#4a5568] hover:text-[#1a2433]"
              }`}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect width="7" height="7" x="3" y="3" rx="1" />
                <rect width="7" height="7" x="14" y="3" rx="1" />
                <rect width="7" height="7" x="14" y="14" rx="1" />
                <rect width="7" height="7" x="3" y="14" rx="1" />
              </svg>
              <span>Categories ({categories.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("stations")}
              className={`flex flex-1 sm:flex-none items-center justify-center gap-2 rounded-md px-4 py-2 text-xs font-bold transition ${
                activeTab === "stations"
                  ? "bg-[#1f5fbf] hover:bg-[#174a96] text-white shadow-sm"
                  : "text-[#4a5568] hover:text-[#1a2433]"
              }`}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
              <span>Stations ({stations.length})</span>
            </button>
          </div>
        </div>

        {/* Status Message */}
        {message && (
          <div
            className={`mb-6 flex items-start gap-3 rounded-lg border p-4 text-xs font-semibold ${
              message.type === "error"
                ? "border-rose-500/40 bg-rose-50 text-rose-700"
                : "border-emerald-500/40 bg-emerald-50 text-emerald-700"
            }`}
          >
            <svg
              className={`mt-0.5 h-4 w-4 shrink-0 ${message.type === "error" ? "text-rose-700" : "text-emerald-700"}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              {message.type === "error" ? (
                <>
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </>
              ) : (
                <>
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <polyline points="22 4 12 14.01 9 11.01" />
                </>
              )}
            </svg>
            <span className="flex-1">{message.text}</span>
            <button type="button" onClick={() => setMessage(null)} className="opacity-70 hover:opacity-100">
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex min-h-[400px] flex-col items-center justify-center rounded-lg border border-[#dde3ea] bg-white text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#1f5fbf]/30 bg-[#1f5fbf]/10 text-[#1f5fbf]">
              <svg className="h-6 w-6 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              </svg>
            </div>
            <p className="mt-4 text-sm font-semibold text-[#1a2433]">Loading menu items & categories...</p>
          </div>
        ) : activeTab === "products" ? (
          /* Products Workspace */
          <div className="grid gap-8 lg:grid-cols-[420px_1fr]">
            {/* Left: Product Form */}
            <div className="h-fit rounded-lg border border-[#dde3ea] bg-white p-4 sm:p-6 shadow-sm">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold text-[#1a2433]">
                    {editingProductId ? "Edit Concession Item" : "Add Concession Item"}
                  </h2>
                  <p className="text-xs text-[#4a5568]">Configure item details and variant pricing</p>
                </div>
                {editingProductId && (
                  <span className="rounded-full border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 px-2.5 py-0.5 text-xs font-bold text-[#1f5fbf]">
                    Editing #{editingProductId}
                  </span>
                )}
              </div>

              <form onSubmit={saveProduct} className="space-y-4">
                {/* Product Name */}
                <div>
                  <label className="block text-sm font-medium text-[#1a2433]">
                    Item Name <span className="text-[#1f5fbf]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={product.name}
                    onChange={(e) => setProduct({ ...product, name: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf] focus:ring-1 focus:ring-[#1f5fbf]/40"
                    placeholder="e.g. Cheese Popcorn Tub"
                  />
                </div>

                {/* Category & Order */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-[#1a2433]">
                      Category <span className="text-[#1f5fbf]">*</span>
                    </label>
                    <select
                      required
                      value={product.categoryId || ""}
                      onChange={(e) => setProduct({ ...product, categoryId: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-2.5 text-xs text-[#1a2433] outline-none transition focus:border-[#1f5fbf] focus:ring-1 focus:ring-[#1f5fbf]/40"
                    >
                      <option value="">Select Category</option>
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-[#1a2433]">
                      Sort Order
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="10000"
                      value={product.sortOrder}
                      onChange={(e) => setProduct({ ...product, sortOrder: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-2.5 text-xs text-[#1a2433] outline-none transition focus:border-[#1f5fbf]"
                    />
                  </div>
                </div>

                {/* Description */}
                <div>
                  <label className="block text-sm font-medium text-[#1a2433]">
                    Description
                  </label>
                  <textarea
                    maxLength={1000}
                    rows={2}
                    value={product.description}
                    onChange={(e) => setProduct({ ...product, description: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf] focus:ring-1 focus:ring-[#1f5fbf]/40"
                    placeholder="Crispy gourmet popcorn seasoned with cheddar cheese..."
                  />
                </div>

                {/* Product Image Uploader */}
                <div className="rounded-md border border-[#dde3ea] bg-[#f7f9fc] p-3.5 space-y-3">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wide text-[#1f5fbf]">
                      Product Image
                    </label>
                    <p className="mt-0.5 text-xs text-[#4a5568]">
                      Upload a photo (PNG, JPG, WebP up to 4 MB) or enter an image URL
                    </p>
                  </div>

                  {/* Hidden file input */}
                  <input
                    ref={fileInputProductRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                    className="hidden"
                    onChange={onProductFileInputChange}
                  />

                  {/* Dropzone area */}
                  <div
                    onDragOver={onProductDragOver}
                    onDragLeave={onProductDragLeave}
                    onDrop={onProductDrop}
                    className={`flex flex-col items-center justify-center rounded-md border-2 border-dashed p-4 text-center transition ${
                      dragActiveProductImage
                        ? "border-[#1f5fbf] bg-[#1f5fbf]/10"
                        : "border-[#c9d2de] bg-[#f7f9fc] hover:border-[#1f5fbf]/50 hover:bg-[#f7f9fc]"
                    }`}
                  >
                    {uploadingProductImage ? (
                      <div className="flex flex-col items-center py-2">
                        <svg className="h-6 w-6 animate-spin text-[#1f5fbf]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                        </svg>
                        <span className="mt-2 text-xs font-semibold text-[#1f5fbf]">Uploading menu image...</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex h-10 w-10 items-center justify-center rounded-md border border-[#1f5fbf]/30 bg-[#1f5fbf]/10 text-[#1f5fbf]">
                          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="17 8 12 3 7 8" />
                            <line x1="12" y1="8" x2="12" y2="15" />
                          </svg>
                        </div>
                        <div className="mt-2">
                          <button
                            type="button"
                            onClick={() => fileInputProductRef.current?.click()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1f5fbf]/15 border border-[#1f5fbf]/30 px-3 py-1 text-xs font-bold text-[#1f5fbf] transition hover:bg-[#1f5fbf]/25"
                          >
                            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <circle cx="12" cy="12" r="10" />
                              <line x1="12" y1="8" x2="12" y2="16" />
                              <line x1="8" y1="12" x2="16" y2="12" />
                            </svg>
                            <span>Browse Image to Upload</span>
                          </button>
                          <span className="block mt-1 text-xs text-[#4a5568]">
                            or drag and drop here (JPG, PNG, WebP up to 4 MB)
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Preview if image URL exists */}
                  {product.imageUrl && (
                    <div className="flex items-center justify-between gap-3 rounded-md border border-[#dde3ea] bg-[#eef1f5] p-2.5">
                      <div className="flex items-center gap-3 overflow-hidden">
                        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-[#c9d2de] bg-white">
                          <Image
                            src={product.imageUrl}
                            alt="Menu Preview"
                            fill
                            sizes="48px"
                            className="object-cover"
                            unoptimized
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-[#1a2433] truncate">Selected Image</p>
                          <p className="text-xs text-[#4a5568] truncate">{product.imageUrl}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => fileInputProductRef.current?.click()}
                          className="rounded-lg border border-[#c9d2de] bg-[#f7f9fc] px-2.5 py-1 text-xs font-medium text-[#4a5568] hover:text-[#1a2433] transition"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => setProduct((prev) => ({ ...prev, imageUrl: "" }))}
                          className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100 transition"
                          title="Remove image"
                        >
                          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Manual URL Input fallback */}
                  <div>
                    <label className="block text-xs font-medium text-[#4a5568]">
                      Or Direct Image URL / Path
                    </label>
                    <input
                      type="text"
                      value={product.imageUrl}
                      onChange={(e) => setProduct({ ...product, imageUrl: e.target.value })}
                      className="mt-1 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                      placeholder="e.g. /food/popcorn.jpg or https://..."
                    />
                  </div>
                </div>

                  <div>
                    <label className="block text-sm font-medium text-[#1a2433]">
                      Highlight Tag (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={product.tag}
                      onChange={(e) => setProduct({ ...product, tag: e.target.value })}
                      className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                      placeholder="e.g. Best Seller, Veg, Must Try"
                    />
                  </div>

                {/* Item type and kitchen station */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="product-item-type" className="block text-sm font-medium text-[#1a2433]">
                      Item Type <span className="text-[#1f5fbf]">*</span>
                    </label>
                    <select
                      id="product-item-type"
                      value={product.itemType}
                      onChange={(e) => {
                        const itemType = e.target.value as ItemType;
                        setProduct({ ...product, itemType, isVeg: vegSymbol(itemType, product.isVeg) });
                      }}
                      className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-2.5 text-xs text-[#1a2433] outline-none transition focus:border-[#1f5fbf] focus:ring-1 focus:ring-[#1f5fbf]/40"
                    >
                      {ITEM_TYPES.map((type) => <option key={type} value={type}>{ITEM_TYPE_LABELS[type]}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="product-station" className="block text-sm font-medium text-[#1a2433]">
                      Station
                    </label>
                    <select
                      id="product-station"
                      value={product.stationId}
                      onChange={(e) => setProduct({ ...product, stationId: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-2.5 text-xs text-[#1a2433] outline-none transition focus:border-[#1f5fbf] focus:ring-1 focus:ring-[#1f5fbf]/40"
                    >
                      <option value={0}>No station</option>
                      {stations.map((station) => <option key={station.id} value={station.id}>{station.name}</option>)}
                    </select>
                  </div>
                </div>

                {/* Desserts and beverages choose their menu symbol; veg and non-veg items have their own. */}
                {(product.itemType === "dessert" || product.itemType === "beverage") && (
                  <fieldset className="rounded-md border border-[#dde3ea] bg-[#f7f9fc] p-3">
                    <legend className="px-1 text-sm font-medium text-[#1a2433]">Symbol on the menu</legend>
                    <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs font-medium text-[#1a2433]">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type="radio" name="product-diet" checked={product.isVeg === true} onChange={() => setProduct({ ...product, isVeg: true })} className="accent-emerald-500" />
                        <VegDot isVeg /> Vegetarian
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type="radio" name="product-diet" checked={product.isVeg === false} onChange={() => setProduct({ ...product, isVeg: false })} className="accent-red-500" />
                        <VegDot isVeg={false} /> Non-vegetarian (contains egg or meat)
                      </label>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type="radio" name="product-diet" checked={product.isVeg === null} onChange={() => setProduct({ ...product, isVeg: null })} className="accent-[#1f5fbf]" />
                        No symbol
                      </label>
                    </div>
                  </fieldset>
                )}

                {/* Available toggle */}
                <div className="flex items-center gap-3 rounded-md border border-[#dde3ea] bg-[#f7f9fc] p-3">
                  <input
                    type="checkbox"
                    id="product-available"
                    checked={product.isAvailable}
                    onChange={(e) => setProduct({ ...product, isAvailable: e.target.checked })}
                    className="h-4 w-4 rounded accent-[#1f5fbf]"
                  />
                  <label htmlFor="product-available" className="cursor-pointer text-xs font-medium text-[#1a2433]">
                    Available for customers to order in cinema
                  </label>
                </div>

                {/* Variants & Pricing */}
                <div className="border-t border-[#dde3ea] pt-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wide text-[#1f5fbf]">
                        Size & Pricing Variants
                      </p>
                      <p className="text-xs text-[#4a5568]">Each item needs at least 1 price option</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setProduct({
                          ...product,
                          variants: [...product.variants, { name: "", price: "" }],
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 px-2.5 py-1 text-xs font-bold text-[#1f5fbf] transition hover:bg-[#1f5fbf]/25"
                    >
                      <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <line x1="12" y1="5" x2="12" y2="19" />
                        <line x1="5" y1="12" x2="19" y2="12" />
                      </svg>
                      <span>Add Size</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {product.variants.map((variant, index) => (
                      <div key={variant.id || index} className="flex items-center gap-2">
                        <input
                          type="text"
                          required
                          maxLength={80}
                          value={variant.name}
                          onChange={(e) => updateVariant(index, "name", e.target.value)}
                          placeholder="e.g. Regular, Large"
                          className="flex-1 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-2 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                        />
                        <div className="relative w-28 shrink-0">
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#4a5568]">
                            ₹
                          </span>
                          <input
                            type="text"
                            required
                            inputMode="decimal"
                            value={variant.price}
                            onChange={(e) => updateVariant(index, "price", e.target.value)}
                            placeholder="120"
                            className="w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] pl-7 pr-3 py-2 text-xs font-semibold text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={product.variants.length === 1}
                          onClick={() =>
                            setProduct({
                              ...product,
                              variants: product.variants.filter((_, i) => i !== index),
                            })
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#c9d2de] bg-white text-[#4a5568] transition hover:border-rose-500/50 hover:bg-rose-500/20 hover:text-rose-700 disabled:opacity-30"
                          aria-label="Remove variant"
                        >
                          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Form Buttons */}
                <div className="flex gap-2.5 pt-3">
                  <button
                    type="submit"
                    disabled={saving || uploadingProductImage || !categories.length}
                    className="flex-1 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : editingProductId ? "Update Product" : "Save Product"}
                  </button>
                  {editingProductId && (
                    <button
                      type="button"
                      onClick={resetProduct}
                      className="rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-4 py-2.5 text-xs font-semibold text-[#4a5568] transition hover:bg-[#e8edf3] hover:text-[#1a2433]"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            </div>

            {/* Right: Products Grid */}
            <div className="space-y-4">
              {/* Product Filters Toolbar */}
              <div className="flex flex-col gap-3 rounded-lg border border-[#dde3ea] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                {/* Category Pills */}
                <div className="no-scrollbar touch-scroll-x flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryFilter("all")}
                    className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${
                      selectedCategoryFilter === "all"
                        ? "bg-[#1f5fbf] hover:bg-[#174a96] text-white"
                        : "border border-[#c9d2de] bg-[#f7f9fc] text-[#4a5568] hover:text-[#1a2433]"
                    }`}
                  >
                    All ({products.length})
                  </button>
                  {categories.map((cat) => {
                    const count = products.filter((p) => p.categoryId === cat.id).length;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategoryFilter(cat.id)}
                        className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                          selectedCategoryFilter === cat.id
                            ? "bg-[#1f5fbf] hover:bg-[#174a96] text-white font-bold"
                            : "border border-[#c9d2de] bg-[#f7f9fc] text-[#4a5568] hover:text-[#1a2433]"
                        }`}
                      >
                        {cat.name} ({count})
                      </button>
                    );
                  })}
                </div>

                {/* Product Search */}
                <div className="relative shrink-0 sm:w-60">
                  <svg
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#1f5fbf]"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search menu..."
                    className="h-9 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] pl-9 pr-3 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                  />
                </div>
              </div>

              {/* Items Card List */}
              {filteredProducts.length === 0 ? (
                <div className="flex min-h-[300px] flex-col items-center justify-center rounded-lg border border-dashed border-[#dde3ea] bg-white p-8 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#c9d2de] bg-[#f7f9fc] text-[#1f5fbf]">
                    <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                      <path d="M18 2v6a3 3 0 0 1-3 3 3 3 0 0 1-3-3V2" />
                      <path d="M15 2v19" />
                      <path d="M6 2v7a3 3 0 0 0 6 0V2" />
                      <path d="M9 2v19" />
                    </svg>
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-[#1a2433]">No products found</h3>
                  <p className="mt-1 text-xs text-[#4a5568]">
                    {searchQuery ? `No menu items match "${searchQuery}"` : "Add your first menu item using the form on the left"}
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {filteredProducts.map((item) => {
                    const catName = categories.find((c) => c.id === item.categoryId)?.name || "Concessions";
                    const stationName = stations.find((station) => station.id === item.stationId)?.name;
                    return (
                      <div
                        key={item.id}
                        className="group flex flex-col justify-between rounded-lg border border-[#dde3ea] bg-white p-4 shadow-sm transition hover:border-[#1f5fbf]/50"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h3 className="text-sm font-bold text-[#1a2433]">{item.name}</h3>
                                {item.tag && (
                                  <span className="rounded-md border border-[#1f5fbf]/40 bg-[#1f5fbf]/15 px-1.5 py-0.5 text-xs font-bold text-[#1f5fbf]">
                                    {item.tag}
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[#4a5568]">
                                <VegDot isVeg={vegSymbol(item.itemType, item.isVeg)} />
                                <span>{ITEM_TYPE_LABELS[item.itemType]}</span>
                                <span aria-hidden="true">·</span>
                                <span>{catName}</span>
                                <span aria-hidden="true">·</span>
                                <span className={stationName ? "" : "text-amber-700"}>{stationName ?? "No station"}</span>
                              </p>
                              {item.description && (
                                <p className="mt-1.5 line-clamp-2 text-xs text-[#4a5568]">{item.description}</p>
                              )}
                            </div>

                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-semibold ${
                                item.isAvailable
                                  ? "bg-emerald-500/15 text-emerald-700 border border-emerald-500/40"
                                  : "bg-rose-500/15 text-rose-700 border border-rose-500/40"
                              }`}
                            >
                              {item.isAvailable ? "Available" : "Hidden"}
                            </span>
                          </div>

                          {/* Variants pricing breakdown */}
                          <div className="mt-3 space-y-1 rounded-md border border-[#dde3ea] bg-[#f7f9fc] p-2.5">
                            {item.variants.map((v) => (
                              <div key={v.id} className="flex items-center justify-between text-xs">
                                <span className="text-[#4a5568]">{v.name}</span>
                                <span className="font-bold text-[#1f5fbf]">{formatPrice(v.pricePaise)}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="mt-3 flex items-center gap-2 border-t border-[#dde3ea] pt-3">
                          <button
                            type="button"
                            onClick={() => editProduct(item)}
                            className="flex-1 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1a2433] transition hover:border-[#1f5fbf]/50 hover:text-[#1a2433]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteProduct(item)}
                            className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : activeTab === "categories" ? (
          /* Categories Workspace */
          <div className="grid gap-8 lg:grid-cols-[400px_1fr]">
            {/* Category Form */}
            <div className="h-fit rounded-lg border border-[#dde3ea] bg-white p-4 sm:p-6 shadow-sm">
              <div className="mb-5">
                <h2 className="text-lg font-bold text-[#1a2433]">
                  {editingCategoryId ? "Edit Menu Category" : "Add Menu Category"}
                </h2>
                <p className="text-xs text-[#4a5568]">Organize food and drink offerings into sections</p>
              </div>

              <form onSubmit={saveCategory} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-[#1a2433]">
                    Category Name <span className="text-[#1f5fbf]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={categoryName}
                    onChange={(e) => setCategoryName(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                    placeholder="e.g. Popcorn, Cold Beverages, Combos"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-[#1a2433]">
                    Display Order
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="10000"
                    value={categoryOrder}
                    onChange={(e) => setCategoryOrder(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] outline-none transition focus:border-[#1f5fbf]"
                  />
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : editingCategoryId ? "Update Category" : "Create Category"}
                  </button>
                  {editingCategoryId && (
                    <button
                      type="button"
                      onClick={resetCategory}
                      className="rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-4 py-2.5 text-xs font-semibold text-[#4a5568] transition hover:bg-[#e8edf3] hover:text-[#1a2433]"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            </div>

            {/* Categories List */}
            <div>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-bold text-[#1a2433]">Active Categories ({categories.length})</h2>
              </div>

              {categories.length === 0 ? (
                <div className="flex min-h-[250px] flex-col items-center justify-center rounded-lg border border-dashed border-[#dde3ea] bg-white p-8 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#c9d2de] bg-[#f7f9fc] text-[#1f5fbf]">
                    <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                      <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
                      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                      <path d="M9 12h6" />
                      <path d="M9 16h6" />
                    </svg>
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-[#1a2433]">No categories configured</h3>
                  <p className="mt-1 text-xs text-[#4a5568]">Add categories to group your cinema food menu</p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {categories.map((category) => {
                    const productCount = products.filter((p) => p.categoryId === category.id).length;
                    return (
                      <div
                        key={category.id}
                        className="flex flex-col justify-between rounded-lg border border-[#dde3ea] bg-white p-4 shadow-sm transition hover:border-[#1f5fbf]/50"
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <h3 className="text-sm font-bold text-[#1a2433]">{category.name}</h3>
                            <p className="mt-1 text-xs text-[#4a5568]">
                              Sort index: {category.sortOrder} • <span className="font-semibold text-[#1f5fbf]">{productCount} items</span>
                            </p>
                          </div>
                          <span className="rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-2 py-0.5 font-mono text-xs text-[#1f5fbf]">
                            #{category.id}
                          </span>
                        </div>

                        <div className="mt-4 flex gap-2 border-t border-[#dde3ea] pt-3">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCategoryId(category.id);
                              setCategoryName(category.name);
                              setCategoryOrder(category.sortOrder);
                            }}
                            className="flex-1 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1a2433] transition hover:border-[#1f5fbf]/50 hover:text-[#1a2433]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteCategory(category)}
                            className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Stations Workspace */
          <div className="grid gap-8 lg:grid-cols-[400px_1fr]">
            <div className="h-fit rounded-lg border border-[#dde3ea] bg-white p-4 sm:p-6 shadow-sm">
              <div className="mb-5">
                <h2 className="text-lg font-bold text-[#1a2433]">
                  {editingStationId ? "Edit Station" : "Add Station"}
                </h2>
                <p className="text-xs text-[#4a5568]">
                  Where items are made, such as Canteen, Kitchen or Juice Bar. Each station gets its own kitchen
                  ticket with only its items. On every cafe screen, Printer settings choose which printer prints each station.
                </p>
              </div>

              <form onSubmit={saveStation} className="space-y-4">
                <div>
                  <label htmlFor="station-name" className="block text-sm font-medium text-[#1a2433]">
                    Station Name <span className="text-[#1f5fbf]">*</span>
                  </label>
                  <input
                    id="station-name"
                    type="text"
                    required
                    maxLength={60}
                    value={stationName}
                    onChange={(e) => setStationName(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] placeholder-[#8a96a8] outline-none transition focus:border-[#1f5fbf]"
                    placeholder="e.g. Canteen, Kitchen, Juice Bar"
                  />
                </div>

                <div>
                  <label htmlFor="station-order" className="block text-sm font-medium text-[#1a2433]">
                    Display Order
                  </label>
                  <input
                    id="station-order"
                    type="number"
                    min="0"
                    max="10000"
                    value={stationOrder}
                    onChange={(e) => setStationOrder(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3.5 py-2.5 text-xs text-[#1a2433] outline-none transition focus:border-[#1f5fbf]"
                  />
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 rounded-md bg-[#1f5fbf] hover:bg-[#174a96] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95 disabled:opacity-50"
                  >
                    {saving ? "Saving..." : editingStationId ? "Update Station" : "Create Station"}
                  </button>
                  {editingStationId && (
                    <button
                      type="button"
                      onClick={resetStation}
                      className="rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-4 py-2.5 text-xs font-semibold text-[#4a5568] transition hover:bg-[#e8edf3] hover:text-[#1a2433]"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            </div>

            <div>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-bold text-[#1a2433]">Stations ({stations.length})</h2>
              </div>

              {stations.length === 0 ? (
                <div className="flex min-h-[250px] flex-col items-center justify-center rounded-lg border border-dashed border-[#dde3ea] bg-white p-8 text-center">
                  <h3 className="text-sm font-bold text-[#1a2433]">No stations yet</h3>
                  <p className="mt-1 max-w-sm text-xs text-[#4a5568]">
                    Without stations, each order prints as one ticket on every screen&apos;s main printer.
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {stations.map((station) => {
                    const productCount = products.filter((p) => p.stationId === station.id).length;
                    return (
                      <div
                        key={station.id}
                        className="flex flex-col justify-between rounded-lg border border-[#dde3ea] bg-white p-4 shadow-sm transition hover:border-[#1f5fbf]/50"
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <h3 className="text-sm font-bold text-[#1a2433]">{station.name}</h3>
                            <p className="mt-1 text-xs text-[#4a5568]">
                              Sort index: {station.sortOrder} • <span className="font-semibold text-[#1f5fbf]">{productCount} items</span>
                            </p>
                          </div>
                          <span className="rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-2 py-0.5 font-mono text-xs text-[#1f5fbf]">
                            #{station.id}
                          </span>
                        </div>

                        <div className="mt-4 flex gap-2 border-t border-[#dde3ea] pt-3">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStationId(station.id);
                              setStationName(station.name);
                              setStationOrder(station.sortOrder);
                            }}
                            className="flex-1 rounded-md border border-[#c9d2de] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1a2433] transition hover:border-[#1f5fbf]/50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteStation(station)}
                            className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      {showImport && (
        <MenuImportDialog
          onClose={() => setShowImport(false)}
          onImported={(summary) => {
            setShowImport(false);
            // The old categories and products are gone: start an empty form.
            setEditingProductId(null);
            setProduct(newProduct());
            setSelectedCategoryFilter("all");
            void refresh().then(() => setMessage({ type: "success", text: summary }));
          }}
        />
      )}
    </main>
  );
}
