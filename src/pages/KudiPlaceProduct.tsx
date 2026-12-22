import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  Download,
  Headphones,
  Loader2,
  ShoppingBag,
  Store,
  Tag,
} from "lucide-react";
import Header from "@/components/Header";
import { Footer } from "@/components/ui/Footer";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/contexts/CurrencyContext";
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";
import { useToast } from "@/hooks/use-toast";
import { readReferralCode } from "@/lib/referral";
import { verifyPaymentWithGateway, type PaymentGateway } from "@/lib/flutterwave";
import { ShareButtons } from "@/components/kudiplace/ShareButtons";
import { PaystackPayButton } from "@/components/kudiplace/PaystackPayButton";
import {
  formatKudiMoney,
  kudiPrice,
  productBreakdown,
  productShareText,
  productShareUrl,
  productTypeLabel,
  resellerBreakdown,
  resellerPrice,
  type KudiProduct,
  type ResellerProduct,
} from "@/lib/kudiplace";
import {
  createMarketplaceOrder,
  getKudiProductFileUrl,
  getMarketplaceProduct,
  getResellerProduct,
  hasPaidProductOrder,
} from "@/lib/kudiplaceApi";

interface OrderResult {
  reference: string;
  amount_kobo: number;
  final_price: number;
  sale_type: string;
}

const KudiPlaceProduct = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, profile, refreshProfile, isAdmin } = useAuth();
  const { currency } = useCurrency();
  const { rates } = usePublicCommissionRates();
  const { toast } = useToast();
  const type = currency === "USD" ? "USD" : "NGN";

  const [product, setProduct] = useState<KudiProduct | null>(null);
  const [reseller, setReseller] = useState<ResellerProduct | null>(null);
  const [loading, setLoading] = useState(true);
  const [orderBusy, setOrderBusy] = useState(false);
  const [order, setOrder] = useState<OrderResult | null>(null);
  const [paid, setPaid] = useState(false);
  const [hasFileAccess, setHasFileAccess] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const resellerId = searchParams.get("reseller");
  const urlRef = searchParams.get("ref");
  const promoterCode = urlRef || readReferralCode() || "";

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const p = await getMarketplaceProduct(id);
        if (cancelled) return;
        setProduct(p);
        if (resellerId) {
          const r = await getResellerProduct(resellerId);
          if (!cancelled) setReseller(r && r.product_id === id ? r : null);
        }
        // Set Open Graph meta tags for social share preview
        if (!cancelled && p?.cover_url) {
          try {
            const metaExists = document.querySelector('meta[property="og:image"]');
            if (!metaExists) {
              const ogImage = document.createElement('meta');
              ogImage.property = "og:image";
              ogImage.content = p.cover_url;
              ogImage.name = "og:image";
              document.head.appendChild(ogImage);
            }
            const ogTitle = document.querySelector('meta[property="og:title"]');
            if (!ogTitle) {
              const ogT = document.createElement('meta');
              ogT.property = "og:title";
              ogT.content = p.title || "Investours book";
              ogT.name = "og:title";
              document.head.appendChild(ogT);
            }
            const ogDesc = document.querySelector('meta[property="og:description"]');
            if (!ogDesc) {
              const ogD = document.createElement('meta');
              ogD.property = "og:description";
              ogD.content = p.description || "Available on KudiPlace";
              ogD.name = "og:description";
              document.head.appendChild(ogD);
            }
          } catch {
            // ignore if meta already exists or error
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, resellerId]);

  useEffect(() => {
    if (!product || !user) {
      setHasFileAccess(false);
      return;
    }
    if (!product.product_file_path) {
      setHasFileAccess(false);
      return;
    }
    if (isAdmin || product.owner_id === user.id) {
      setHasFileAccess(true);
      return;
    }
    let cancelled = false;
    hasPaidProductOrder(user.id, product.id)
      .then((owned) => {
        if (!cancelled) setHasFileAccess(owned);
      })
      .catch(() => {
        if (!cancelled) setHasFileAccess(false);
      });
    return () => {
      cancelled = true;
    };
  }, [product, user, isAdmin]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Header brandLabel="KudiPlace" />
        <div className="flex justify-center pb-20 pt-32">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="min-h-screen bg-background">
        <Header brandLabel="KudiPlace" />
        <div className="container mx-auto px-4 pb-20 pt-32 text-center">
          <h1 className="text-2xl font-bold">Product not found</h1>
          <p className="mt-2 text-muted-foreground">This product is unavailable or was removed.</p>
          <Button asChild className="mt-5">
            <Link to="/kudiplace">Back to KudiPlace</Link>
          </Button>
        </div>
        <Footer />
      </div>
    );
  }

  const base = kudiPrice(product, type);
  const sale = reseller ? resellerPrice(reseller, type) : base;
  const saleType =
    order?.sale_type === "direct"
      ? "direct"
      : order?.sale_type === "franchisee"
        ? "franchisee"
        : "affiliate";
  const defaultBreakdown = reseller
    ? resellerBreakdown(base, sale, type, rates.marketplaceCommission)
    : productBreakdown(base, type, saleType, rates, product.franchise_commission_rate);
  const finalPrice = order ? Number(order.final_price) : defaultBreakdown.final;
  const ownProduct = user?.id === product.owner_id;
  const isResellerSale = Boolean(reseller);
  const Icon = product.product_type === "audiobook" ? Headphones : BookOpen;
  const shareUrl = productShareUrl(product.id, profile?.referral_code ?? "");
  const shareText = productShareText(product, shareUrl);

  const handleBuy = async () => {
    if (!user) {
      navigate(`/auth?mode=login&redirect=${encodeURIComponent(`/kudiplace/product/${product.id}`)}`);
      return;
    }
    setOrderBusy(true);
    try {
      const result = await createMarketplaceOrder({
        productId: product.id,
        resellerProductId: reseller?.id ?? null,
        promoterCode: isResellerSale ? null : promoterCode || null,
        currency: type,
      });
      if (!result?.success) throw new Error("Could not create the order.");
      setOrder(result as unknown as OrderResult);
    } catch (error) {
      toast({
        title: "Could not start checkout",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setOrderBusy(false);
    }
  };

  const confirmPayment = async (
    reference: string,
    gateway: PaymentGateway,
    transactionId?: string,
  ) => {
    try {
      await verifyPaymentWithGateway(gateway, reference, transactionId);
      await refreshProfile();
      setPaid(true);
      setOrder(null);
      if (product.product_file_path) setHasFileAccess(true);
      toast({ title: "Purchase complete!", description: `You now own ${product.title}.` });
    } catch (error) {
      toast({
        title: "Activation pending",
        description:
          error instanceof Error ? error.message : "Payment received. Activation will complete automatically.",
        variant: "destructive",
      });
    }
  };

  const handleDownload = async () => {
    if (!product?.product_file_path) return;
    setDownloading(true);
    try {
      const url = await getKudiProductFileUrl(product.product_file_path);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast({
        title: "Could not download the product",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Header brandLabel="KudiPlace" />
      <main className="container mx-auto px-4 pb-16 pt-24">
        <Link to="/kudiplace" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to Marketplace
        </Link>

        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="overflow-hidden lg:col-span-2">
            <div className="aspect-[4/3] w-full bg-gradient-to-br from-primary/15 to-accent/15">
              {product.cover_url ? (
                <img src={product.cover_url} alt={product.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-primary/20 to-accent/20 px-6 text-center">
                  <span className="text-5xl font-bold text-primary/70">
                    {(product.title || "?").trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="line-clamp-3 text-sm font-medium text-primary/80">{product.title}</span>
                </div>
              )}
            </div>
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="gap-1">
                  <Icon className="h-3 w-3" /> {productTypeLabel(product.product_type)}
                </Badge>
                {reseller ? (
                  <Badge className="gap-1">
                    <Tag className="h-3 w-3" /> Reseller store
                  </Badge>
                ) : null}
              </div>
              <div className="text-sm text-muted-foreground">
                Sold by{" "}
                <Link to={`/kudiplace/store/${product.owner_id}`} className="font-medium text-primary hover:underline">
                  {product.store_name || product.owner_name || "Investours Creator"}
                </Link>
              </div>
              <div className="pt-1">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Share and earn {Math.round(rates.affiliateCommission * 100)}%
                </p>
                <ShareButtons url={shareUrl} text={shareText} compact />
              </div>
            </CardContent>
          </Card>

                    <div className="space-y-5 lg:col-span-3">
            <div>
              <h1 className="text-2xl font-bold md:text-3xl">{product.title}</h1>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <p className="text-2xl font-extrabold text-primary">{formatKudiMoney(finalPrice, type)}</p>
                {reseller ? <Badge variant="secondary">Reseller price</Badge> : null}
              </div>
              {product.description ? (
                <p className="mt-3 whitespace-pre-line text-muted-foreground">{product.description}</p>
              ) : null}
            </div>

            {paid ? (
              <Card className="border-green-300 bg-green-50">
                <CardContent className="p-4 text-sm text-green-800">
                  Payment confirmed. Your purchase is complete.
                </CardContent>
              </Card>
            ) : null}

            {hasFileAccess && product.product_file_path ? (
              <Card className="border-primary/30">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <span className="flex items-center gap-2">
                    <Download className="h-4 w-4 text-primary" />
                    {product.product_file_name || "Product file"}
                  </span>
                  <Button size="sm" onClick={handleDownload} disabled={downloading}>
                    {downloading ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="mr-1.5 h-4 w-4" />
                    )}
                    Download Product
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {ownProduct && !paid ? (
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <span>This is your product.</span>
                  <Button asChild variant="outline" size="sm">
                    <Link to="/dashboard/my-store">
                      <Store className="mr-1.5 h-4 w-4" /> Open My Store
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            ) : null}

            {paid ? null : order ? (
              <Card className="border-primary/30 shadow-sm">
                <CardContent className="space-y-3 p-4">
                  <p className="text-sm font-medium">Complete your payment</p>
                  <p className="text-sm text-muted-foreground">
                    Choose Paystack or Flutterwave to unlock this product.
                  </p>
                  <PaystackPayButton
                    email={profile?.email ?? user?.email ?? ""}
                    amountKobo={Number(order.amount_kobo)}
                    currency={type}
                    reference={order.reference}
                    label={`Pay ${formatKudiMoney(finalPrice, type)}`}
                    className="w-full"
                    title="KudiPlace Product"
                    description={product.title}
                    customerName={profile?.full_name ?? undefined}
                    customerPhone={profile?.phone ?? undefined}
                    metadata={{
                      user_id: user?.id ?? "",
                      payment_type: "marketplace",
                      product_id: product.id,
                      reseller_product_id: reseller?.id ?? null,
                      currency: type,
                    }}
                    onSuccess={confirmPayment}
                    onClose={() => toast({ title: "Payment cancelled", description: "You closed the payment window." })}
                  />
                </CardContent>
              </Card>
            ) : (
              <div className="sticky bottom-3 z-20 rounded-xl border border-primary/20 bg-background/95 p-3 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-background/85 sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
                <Button size="lg" className="h-12 w-full text-base font-semibold" onClick={handleBuy} disabled={orderBusy}>
                  {orderBusy ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <ShoppingBag className="mr-2 h-5 w-5" />}
                  Buy Now - {formatKudiMoney(finalPrice, type)}
                </Button>
                {!user ? (
                  <p className="mt-2 text-center text-xs text-muted-foreground">You'll be asked to sign in to complete your purchase.</p>
                ) : null}
                {isAdmin ? (
                  <p className="mt-2 text-center text-xs text-muted-foreground">Admin preview: buy button is visible for testing.</p>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </main>
      <div className="container mx-auto px-4 pb-8">
        <p className="text-xs text-muted-foreground leading-relaxed">
          *Non-Exclusive Distribution Right &amp; Product Delisting* By publishing or listing your digital products on KudiPlace or using BookMaker AI tools, you retain full ownership of your work while granting Investours non-exclusive, global rights to market, distribute, and authorize franchise resale of those products across our marketplace and partner network. You may request to remove or delist a published product at any time by providing thirty (30) days' written notice to Investours; upon delisting, the product will be withdrawn from new sales and franchise catalogues, while all purchases and downloads completed prior to the effective removal date shall remain valid and unaffected for existing buyers.
        </p>
      </div>
      <Footer />
    </div>
  );
};

export default KudiPlaceProduct;
