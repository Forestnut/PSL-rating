import * as React from "react";
import { ExternalLink, MessageSquarePlus, Search, ShoppingBag, Star } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Controls";
import { Badge } from "@/components/ui/Indicators";
import { Callout, EmptyState, Panel } from "@/components/ui/Surfaces";
import { pickLocale, useLocale } from "@/lib/i18n";
import { describeSocialError, isSocialSchemaMissing } from "@/lib/social/errors";
import { listCuratedProducts, listProductReviews, submitProductReview } from "@/lib/social/guides";
import {
  PRODUCT_BUDGET_TIERS,
  SEED_CURATED_PRODUCTS,
  addSandboxProductReview,
  createSeedCatalogSandbox,
  filterCuratedProducts,
  mapCloudProductToItem,
  readCatalogSandbox,
  writeCatalogSandbox,
  type CatalogSandboxState,
  type CuratedProductItem,
  type ProductBudgetTier,
  type SandboxProductReview,
} from "@/lib/social/forumGuidesSandbox";
import type { ProductCategory, PublicProfileSummary } from "@/lib/social/types";
import { supabase } from "@/lib/supabase";
import { useAppCapabilities, useAuthStore } from "@/store/auth";

const PRODUCT_CATEGORIES: readonly { id: ProductCategory; en: string; pl: string }[] = [
  { id: "cleanser", en: "Cleanser", pl: "Oczyszczanie" },
  { id: "moisturizer", en: "Moisturizer", pl: "Nawilżanie" },
  { id: "sunscreen", en: "Sunscreen", pl: "SPF" },
  { id: "treatment", en: "Actives", pl: "Składniki aktywne" },
  { id: "grooming", en: "Grooming", pl: "Grooming" },
  { id: "haircare", en: "Haircare", pl: "Włosy" },
  { id: "dental", en: "Dental", pl: "Higiena jamy ustnej" },
  { id: "tools", en: "Zero-cost & Tools", pl: "Nawyki i narzędzia" },
];

export function ProductsTab() {
  const locale = useLocale();
  const L = <T,>(en: T, pl: T): T => pickLocale(locale, { en, pl });

  const capabilities = useAppCapabilities();
  const user = useAuthStore((s) => s.user);

  const [sandbox, setSandbox] = React.useState<CatalogSandboxState>(() => createSeedCatalogSandbox());
  const [cloudProducts, setCloudProducts] = React.useState<CuratedProductItem[] | null>(null);
  const [cloudReviewsByProduct, setCloudReviewsByProduct] = React.useState<Record<string, SandboxProductReview[]>>({});
  const [usingCloud, setUsingCloud] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const [budget, setBudget] = React.useState<ProductBudgetTier | "all">("all");
  const [category, setCategory] = React.useState<ProductCategory | "all">("all");
  const [query, setQuery] = React.useState("");

  const [activeReviewProductId, setActiveReviewProductId] = React.useState<string | null>(null);
  const [rating, setRating] = React.useState("5");
  const [reviewBody, setReviewBody] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    setSandbox(readCatalogSandbox());
  }, []);

  React.useEffect(() => {
    const client = capabilities.readSocial ? supabase() : null;
    if (!client) {
      setUsingCloud(false);
      setCloudProducts(null);
      return;
    }

    let active = true;
    void listCuratedProducts(client)
      .then((rows) => {
        if (!active) return;
        if (rows.length > 0) {
          setCloudProducts(rows.map(mapCloudProductToItem));
          setUsingCloud(true);
        } else {
          setUsingCloud(false);
          setCloudProducts(null);
        }
      })
      .catch((err) => {
        if (!active) return;
        if (!isSocialSchemaMissing(err as { code?: string; message?: string })) {
          setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
        }
        setUsingCloud(false);
      });

    return () => {
      active = false;
    };
  }, [capabilities.readSocial, locale]);

  const loadCloudReviews = React.useCallback(
    async (productId: string) => {
      const client = supabase();
      if (!client) return;
      try {
        const rows = await listProductReviews(client, productId);
        const authorIds = Array.from(new Set(rows.map((r) => r.author_id)));
        const profilesRes =
          authorIds.length > 0
            ? await client.from("profiles").select("id,username,display_name,avatar_url").in("id", authorIds)
            : { data: [] };
        const profileMap = new Map<string, PublicProfileSummary>();
        for (const p of (profilesRes.data ?? []) as PublicProfileSummary[]) {
          profileMap.set(p.id, p);
        }
        setCloudReviewsByProduct((prev) => ({
          ...prev,
          [productId]: rows.map((r) => ({
            ...r,
            author: profileMap.get(r.author_id) ?? {
              id: r.author_id,
              username: `member_${r.author_id.slice(0, 6)}`,
              display_name: null,
              avatar_url: null,
            },
          })),
        }));
      } catch (err) {
        setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
      }
    },
    [locale],
  );

  const updateSandbox = React.useCallback((updater: (prev: CatalogSandboxState) => CatalogSandboxState) => {
    setSandbox((prev) => {
      const next = updater(prev);
      writeCatalogSandbox(next);
      return next;
    });
  }, []);

  const products = usingCloud && cloudProducts ? cloudProducts : SEED_CURATED_PRODUCTS;
  const filteredProducts = React.useMemo(
    () => filterCuratedProducts(products, { budget, category, query }),
    [products, budget, category, query],
  );

  const handleOpenReviews = (productId: string) => {
    const next = activeReviewProductId === productId ? null : productId;
    setActiveReviewProductId(next);
    setReviewBody("");
    setRating("5");
    if (next && usingCloud && !cloudReviewsByProduct[next]) {
      void loadCloudReviews(next);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent, productId: string) => {
    e.preventDefault();
    setNotice(null);
    const parsedRating = Number(rating);
    setSubmitting(true);
    try {
      if (usingCloud && capabilities.writeSocial && user) {
        const client = supabase();
        if (!client) throw new Error("Cloud client unavailable.");
        await submitProductReview(client, {
          productId,
          authorId: user.id,
          rating: parsedRating,
          body: reviewBody.trim(),
        });
        await loadCloudReviews(productId);
      } else {
        updateSandbox(
          (prev) => addSandboxProductReview(prev, { productId, rating: parsedRating, body: reviewBody }).state,
        );
      }
      setReviewBody("");
      setRating("5");
    } catch (err) {
      setNotice(describeSocialError(err as { code?: string; message?: string }, locale));
    } finally {
      setSubmitting(false);
    }
  };

  const budgetBadgeTone = (tier: ProductBudgetTier) => {
    if (tier === "free") return "good" as const;
    if (tier === "low") return "accent" as const;
    return "neutral" as const;
  };

  const budgetLabel = (tier: ProductBudgetTier) => {
    const match = PRODUCT_BUDGET_TIERS.find((b) => b.id === tier);
    return match ? L(match.en, match.pl) : tier;
  };

  return (
    <div className="space-y-4" data-testid="community-products-tab">
      {notice ? (
        <Callout tone="warn" title={L("Notice", "Informacja")}>
          {notice}
        </Callout>
      ) : null}

      <Panel className="space-y-3 p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1 md:max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
              aria-hidden
            />
            <Input
              data-testid="products-search"
              type="search"
              className="pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={L("Search products, ingredients, or basics…", "Szukaj produktów, składników lub podstaw…")}
              aria-label={L("Search products", "Szukaj produktów")}
            />
          </div>

          <Select
            aria-label={L("Product category", "Kategoria produktu")}
            value={category}
            onChange={(e) => setCategory(e.target.value as ProductCategory | "all")}
          >
            <option value="all">{L("All categories", "Wszystkie kategorie")}</option>
            {PRODUCT_CATEGORIES.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {L(cat.en, cat.pl)}
              </option>
            ))}
          </Select>
        </div>

        {/* Budget tier filters ($0 / low / moderate) */}
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={L("Budget filter", "Filtr budżetu")}
          data-testid="products-budget-filter"
        >
          <Button
            type="button"
            size="xs"
            variant={budget === "all" ? "primary" : "outline"}
            onClick={() => setBudget("all")}
          >
            {L("All budgets", "Każdy budżet")}
          </Button>
          {PRODUCT_BUDGET_TIERS.map((tier) => (
            <Button
              key={tier.id}
              type="button"
              size="xs"
              variant={budget === tier.id ? "primary" : "outline"}
              onClick={() => setBudget(tier.id)}
              data-testid={`budget-filter-${tier.id}`}
            >
              {L(tier.en, tier.pl)}
            </Button>
          ))}
        </div>
      </Panel>

      {filteredProducts.length === 0 ? (
        <EmptyState
          title={L("No products match your filters", "Brak produktów dla wybranych filtrów")}
          description={L(
            "Reset the budget or category filter to browse all evidence-backed essentials.",
            "Zresetuj filtr budżetu lub kategorii, aby zobaczyć cały katalog.",
          )}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredProducts.map((product) => {
            const reviews = usingCloud
              ? (cloudReviewsByProduct[product.id] ?? [])
              : sandbox.reviews.filter((r) => r.product_id === product.id);
            const avgRating =
              reviews.length > 0 ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : null;
            const expanded = activeReviewProductId === product.id;

            return (
              <article key={product.id} data-testid={`curated-product-${product.slug}`}>
                <Panel className="flex h-full flex-col justify-between gap-4 p-4 sm:p-5">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={budgetBadgeTone(product.budget)}>{budgetLabel(product.budget)}</Badge>
                        <Badge tone="neutral">{product.category}</Badge>
                      </div>
                      {avgRating !== null ? (
                        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-ink">
                          <Star className="h-3.5 w-3.5 fill-warn text-warn" aria-hidden />
                          {avgRating.toFixed(1)} ({reviews.length})
                        </span>
                      ) : (
                        <span className="text-xs text-faint">{L("No reviews yet", "Brak recenzji")}</span>
                      )}
                    </div>

                    <div>
                      <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
                        <ShoppingBag className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                        {product.name}
                      </h3>
                      {product.brand ? <p className="text-xs text-faint">{product.brand}</p> : null}
                      <p className="mt-1.5 text-xs leading-relaxed text-muted">
                        {L(product.description.en, product.description.pl)}
                      </p>
                    </div>

                    <div className="rounded-lg border border-line bg-raised p-3 text-xs">
                      <span className="font-semibold text-ink">{L("What to look for: ", "Na co zwracać uwagę: ")}</span>
                      <span className="text-muted">{L(product.what_to_look_for.en, product.what_to_look_for.pl)}</span>
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-line pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => handleOpenReviews(product.id)}
                        leadingIcon={<MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />}
                      >
                        {expanded
                          ? L("Hide reviews", "Ukryj recenzje")
                          : L(`Reviews (${reviews.length})`, `Recenzje (${reviews.length})`)}
                      </Button>

                      {product.info_url ? (
                        <a
                          href={product.info_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                        >
                          {L("Learn more", "Więcej")}
                          <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      ) : null}
                    </div>

                    {expanded ? (
                      <div className="space-y-3 rounded-xl border border-line bg-raised p-3">
                        <form onSubmit={(e) => void handleSubmitReview(e, product.id)} className="space-y-2.5">
                          <div className="flex items-center gap-2">
                            <Field label={L("Rating", "Ocena")}>
                              <Select
                                aria-label={L("Star rating", "Ocena w gwiazdkach")}
                                value={rating}
                                onChange={(e) => setRating(e.target.value)}
                              >
                                <option value="5">5 / 5</option>
                                <option value="4">4 / 5</option>
                                <option value="3">3 / 5</option>
                                <option value="2">2 / 5</option>
                                <option value="1">1 / 5</option>
                              </Select>
                            </Field>
                          </div>
                          <Textarea
                            rows={2}
                            maxLength={1500}
                            value={reviewBody}
                            onChange={(e) => setReviewBody(e.target.value)}
                            placeholder={L("Share how it worked for your skin or routine…", "Opisz swoje wrażenia…")}
                          />
                          <div className="flex justify-end">
                            <Button type="submit" size="xs" variant="primary" loading={submitting}>
                              {L("Post review", "Dodaj recenzję")}
                            </Button>
                          </div>
                        </form>

                        {reviews.length > 0 ? (
                          <div className="space-y-2 border-t border-line pt-2.5">
                            {reviews.map((rev) => (
                              <div key={rev.id} className="rounded-lg bg-panel p-2.5 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-ink">
                                    {rev.author.display_name || `@${rev.author.username}`}
                                  </span>
                                  <span className="font-mono text-warn">{rev.rating}/5</span>
                                </div>
                                {rev.body ? <p className="mt-1 text-muted">{rev.body}</p> : null}
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </Panel>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
