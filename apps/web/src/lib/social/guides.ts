import type { SupabaseClient } from "@supabase/supabase-js";
import type { CuratedGuideRow, CuratedProductRow, GuideCategory, ProductCategory, ProductReviewRow } from "./types";

const GUIDE_SELECT =
  "id,slug,title,summary,body,category,difficulty,read_minutes,locale,is_published,sort_order,created_at";
const PRODUCT_SELECT =
  "id,slug,name,brand,category,description,what_to_look_for,info_url,is_published,sort_order,created_at";
const REVIEW_SELECT = "id,product_id,author_id,rating,body,is_hidden,hidden_reason,created_at";

export async function listCuratedGuides(
  client: SupabaseClient,
  options: { category?: GuideCategory; locale?: string } = {},
): Promise<CuratedGuideRow[]> {
  let query = client.from("curated_guides").select(GUIDE_SELECT).order("sort_order", { ascending: true });
  if (options.category) query = query.eq("category", options.category);
  if (options.locale) query = query.eq("locale", options.locale);

  const res = await query;
  if (res.error) throw res.error;
  return (res.data ?? []) as CuratedGuideRow[];
}

export async function listCompletedGuideIds(client: SupabaseClient, userId: string): Promise<string[]> {
  const res = await client.from("user_guide_progress").select("guide_id").eq("user_id", userId);
  if (res.error) throw res.error;
  return ((res.data ?? []) as { guide_id: string }[]).map((row) => row.guide_id);
}

export async function setGuideCompleted(
  client: SupabaseClient,
  userId: string,
  guideId: string,
  completed: boolean,
): Promise<void> {
  const res = completed
    ? await client.from("user_guide_progress").insert({ user_id: userId, guide_id: guideId })
    : await client.from("user_guide_progress").delete().eq("user_id", userId).eq("guide_id", guideId);
  if (res.error) throw res.error;
}

export async function listCuratedProducts(
  client: SupabaseClient,
  options: { category?: ProductCategory } = {},
): Promise<CuratedProductRow[]> {
  let query = client.from("curated_products").select(PRODUCT_SELECT).order("sort_order", { ascending: true });
  if (options.category) query = query.eq("category", options.category);

  const res = await query;
  if (res.error) throw res.error;
  return (res.data ?? []) as CuratedProductRow[];
}

export async function listProductReviews(client: SupabaseClient, productId: string): Promise<ProductReviewRow[]> {
  const res = await client
    .from("product_reviews")
    .select(REVIEW_SELECT)
    .eq("product_id", productId)
    .order("created_at", { ascending: false });

  if (res.error) throw res.error;
  return (res.data ?? []) as ProductReviewRow[];
}

export async function submitProductReview(
  client: SupabaseClient,
  input: { productId: string; authorId: string; rating: number; body?: string },
): Promise<ProductReviewRow> {
  const rating = Math.round(input.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new Error("Rating must be an integer between 1 and 5.");
  }
  const body = (input.body ?? "").trim();
  if (body.length > 1500) {
    throw new Error("Review must be at most 1500 characters.");
  }

  const res = await client
    .from("product_reviews")
    .insert({
      product_id: input.productId,
      author_id: input.authorId,
      rating,
      body,
    })
    .select(REVIEW_SELECT)
    .single();

  if (res.error) throw res.error;
  return res.data as ProductReviewRow;
}
