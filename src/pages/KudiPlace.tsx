import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Crown, Loader2, Search, ShieldCheck, Store, TrendingUp } from "lucide-react";
import Header from "@/components/Header";
import { Footer } from "@/components/ui/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ProductCard } from "@/components/kudiplace/ProductCard";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/contexts/CurrencyContext";
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";
import { listMarketplaceProducts } from "@/lib/kudiplaceApi";
import type { KudiProduct, ProductType } from "@/lib/kudiplace";

const KudiPlace = () => {
  const { user } = useAuth();
  const { currency } = useCurrency();
  const { rates, error: ratesError } = usePublicCommissionRates();
  const [products, setProducts] = useState<KudiProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [type, setType] = useState<ProductType | "all">("all");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listMarketplaceProducts({ type, search })
      .then((rows) => {
        if (!cancelled) setProducts(rows);
      })
      .catch(() => {
        if (!cancelled) setProducts([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [type, search]);

  return (
    <div className="min-h-screen bg-background">
      <Header brandLabel="KudiPlace" />
      <main className="pt-20">
        <section className="border-b bg-gradient-to-br from-primary/10 via-background to-accent/10 py-14">
          <div className="container mx-auto px-4 text-center">
            <Badge variant="outline" className="mb-4 gap-1">
              <BookOpen className="h-3 w-3 text-primary" /> KudiPlace by Investours
            </Badge>
            <h1 className="mx-auto max-w-4xl text-3xl font-bold leading-tight md:text-5xl">
              Digital Products Marketplace &amp; Franchising
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
              Buy ebooks and audiobooks from creators. Share any product and earn{" "}
              {Math.round(rates.affiliateCommission * 100)}% affiliate commission. Franchise
              listings use a default {Math.round(rates.franchiseDefaultMargin * 100)}% margin.
            </p>
            {ratesError ? (
              <p role="status" className="mx-auto mt-2 max-w-2xl text-sm text-destructive">
                Current commission rates could not be verified; displayed estimates may be outdated.
              </p>
            ) : null}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button asChild size="lg">
                <a href="#products">Browse Marketplace</a>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link to="/kudiplace/franchise">
                  <Crown className="mr-2 h-4 w-4" /> Franchise Plans
                </Link>
              </Button>
              {user ? (
                <Button asChild size="lg" variant="outline">
                  <Link to="/dashboard/my-store">
                    <Store className="mr-2 h-4 w-4" /> My Store
                  </Link>
                </Button>
              ) : null}
            </div>
            <div className="mx-auto mt-8 grid max-w-3xl gap-3 text-left sm:grid-cols-3">
              <Card className="bg-card/70">
                <CardContent className="flex items-start gap-3 p-4">
                  <TrendingUp className="mt-0.5 h-5 w-5 text-primary" />
                  <div>
                    <p className="text-sm font-semibold">{Math.round(rates.affiliateCommission * 100)}% Affiliate</p>
                    <p className="text-xs text-muted-foreground">Share any product link with your referral ID.</p>
                  </div>
                </CardContent>
              </Card>
              <Card className="bg-card/70">
                <CardContent className="flex items-start gap-3 p-4">
                  <ShieldCheck className="mt-0.5 h-5 w-5 text-primary" />
                  <div>
                    <p className="text-sm font-semibold">Checkout Total</p>
                    <p className="text-xs text-muted-foreground">
                      Final price and any applicable taxes are shown before payment.
                    </p>
                  </div>
                </CardContent>
              </Card>
              <Card className="bg-card/70">
                <CardContent className="flex items-start gap-3 p-4">
                  <Crown className="mt-0.5 h-5 w-5 text-primary" />
                  <div>
                    <p className="text-sm font-semibold">Franchise {Math.round(rates.franchiseDefaultMargin * 100)}%</p>
                    <p className="text-xs text-muted-foreground">Get all matching products in your store plus monthly ad allowance.</p>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        <section id="products" className="container mx-auto px-4 py-10">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-2xl font-bold">General Market</h2>
              <p className="text-sm text-muted-foreground">
                Every product here can be shared. Your referral ID is added to each share link.
              </p>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search products"
                  className="w-full pl-8 sm:w-48"
                />
              </div>
              <Select value={type} onValueChange={(v) => setType(v as ProductType | "all")}>
                <SelectTrigger className="w-full sm:w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem value="ebook">Ebooks</SelectItem>
                  <SelectItem value="audiobook">Audiobooks</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {loading ? (
            <div className="flex justify-center py-16">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : products.length === 0 ? (
            <Card>
              <CardContent className="py-14 text-center">
                <BookOpen className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" />
                <h3 className="font-semibold">No products yet</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Published products from creators will appear here.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {products.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}
        </section>
      </main>
      <div className="container mx-auto px-4 pb-8">
        <h3 className="text-sm font-semibold text-foreground mb-1">Non-Exclusive Distribution Right &amp; Product Delisting</h3>
        <p className="text-xs text-muted-foreground leading-relaxed">
          By publishing or listing your digital products on KudiPlace or using BookMaker AI tools, you retain full ownership of your work while granting Investours non-exclusive, global rights to market, distribute, and authorize franchise resale of those products across our marketplace and partner network. You may request to remove or delist a published product at any time by providing thirty (30) days' written notice to Investours; upon delisting, the product will be withdrawn from new sales and franchise catalogues, while all purchases and downloads completed prior to the effective removal date shall remain valid and unaffected for existing buyers.
        </p>
      </div>
      <Footer />
    </div>
  );
};

export default KudiPlace;
