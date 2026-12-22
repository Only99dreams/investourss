import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Loader2, Store } from "lucide-react";
import Header from "@/components/Header";
import { Footer } from "@/components/ui/Footer";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { ProductCard } from "@/components/kudiplace/ProductCard";
import { ShareButtons } from "@/components/kudiplace/ShareButtons";
import { listResellerProducts, listStoreProducts } from "@/lib/kudiplaceApi";
import { storeShareUrl, type KudiProduct, type ResellerProduct } from "@/lib/kudiplace";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db: any = supabase;

const KudiPlaceStore = () => {
  const { userId } = useParams<{ userId: string }>();
  const { profile } = useAuth();
  const [storeName, setStoreName] = useState("Personal Store");
  const [products, setProducts] = useState<KudiProduct[]>([]);
  const [resellerProducts, setResellerProducts] = useState<ResellerProduct[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const [{ data: store }, myProducts, markup] = await Promise.all([
          db.from("user_stores").select("store_name").eq("user_id", userId).maybeSingle(),
          listStoreProducts(userId),
          listResellerProducts(userId),
        ]);
        if (cancelled) return;
        if (store?.store_name) setStoreName(store.store_name);
        setProducts(myProducts.filter((p) => p.is_published));
        setResellerProducts(markup);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const shareUrl = storeShareUrl(userId ?? "", profile?.referral_code);

  return (
    <div className="min-h-screen bg-background">
      <Header brandLabel="KudiPlace" />
      <main className="container mx-auto px-4 pb-16 pt-24">
        <Link to="/kudiplace" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to Marketplace
        </Link>

        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Badge variant="outline" className="mb-2 gap-1">
              <Store className="h-3 w-3 text-primary" /> Personal Store
            </Badge>
            <h1 className="text-3xl font-bold">{storeName}</h1>
          </div>
          <ShareButtons url={shareUrl} text={`Visit ${storeName} on KudiPlace by Investours`} compact />
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : products.length === 0 && resellerProducts.length === 0 ? (
          <p className="py-16 text-center text-muted-foreground">This store has no products yet.</p>
        ) : (
          <div className="space-y-10">
            {products.length > 0 ? (
              <section>
                <h2 className="mb-4 text-xl font-semibold">Store Products</h2>
                <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                  {products.map((product) => (
                    <ProductCard key={product.id} product={product} />
                  ))}
                </div>
              </section>
            ) : null}
            {resellerProducts.length > 0 ? (
              <section>
                <h2 className="mb-4 text-xl font-semibold">Marked-up Products</h2>
                <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                  {resellerProducts.map((r) =>
                    r.product ? (
                      <ProductCard key={r.id} product={r.product} reseller={r} />
                    ) : null,
                  )}
                </div>
              </section>
            ) : null}
          </div>
        )}
        <div className="mt-10 text-center">
          <Button asChild variant="outline">
            <Link to="/kudiplace">Explore the Marketplace</Link>
          </Button>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default KudiPlaceStore;
