import { useState } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Headphones, Pencil, Share2, Tag, Trash2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCurrency } from "@/contexts/CurrencyContext";
import { useAuth } from "@/hooks/useAuth";
import { usePublicCommissionRates } from "@/hooks/usePublicCommissionRates";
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
import { ShareButtons } from "@/components/kudiplace/ShareButtons";

interface ProductCardProps {
  product: KudiProduct;
  reseller?: ResellerProduct | null;
  showShare?: boolean;
  showOwner?: boolean;
  showBuy?: boolean;
  onEditListing?: () => void;
  onDeleteListing?: () => void;
}

export function ProductCard({
  product,
  reseller,
  showShare = true,
  showOwner = true,
  showBuy = true,
  onEditListing,
  onDeleteListing,
}: ProductCardProps) {
  const [shareOpen, setShareOpen] = useState(false);
  const { currency } = useCurrency();
  const { profile } = useAuth();
  const { rates, error: ratesError } = usePublicCommissionRates();
  const type = currency === "USD" ? "USD" : "NGN";
  const base = kudiPrice(product, type);
  const salePrice = reseller ? resellerPrice(reseller, type) : base;
  const resellerSplit = reseller
    ? resellerBreakdown(base, salePrice, type, rates.marketplaceCommission)
    : null;
  const breakdown = reseller ? null : productBreakdown(base, type, "affiliate", rates);
  const displayPrice = resellerSplit ? resellerSplit.final : (breakdown?.final ?? base);
  const shareUrl = productShareUrl(product.id, profile?.referral_code);
  const shareText = productShareText(product, shareUrl);
  const Icon = product.product_type === "audiobook" ? Headphones : BookOpen;
  const productLink = `/kudiplace/product/${product.id}${reseller ? `?reseller=${reseller.id}` : ""}`;

  return (
    <Card className="flex h-full flex-col overflow-hidden transition-colors hover:border-primary/40">
      <div className="aspect-[210/297] w-full overflow-hidden bg-secondary/40">
        {product.cover_url ? (
          <img src={product.cover_url} alt={product.title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-primary/20 via-primary/10 to-accent/20 px-4 text-center">
            <span className="text-3xl font-bold text-primary/70">
              {(product.title || "?").trim().charAt(0).toUpperCase()}
            </span>
            <span className="break-words text-xs font-medium text-primary/80">{product.title}</span>
          </div>
        )}
      </div>
      <CardContent className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="gap-1 text-[10px]">
            <Icon className="h-3 w-3" />
            {productTypeLabel(product.product_type)}
          </Badge>
          {reseller ? (
            <Badge className="text-[10px]">
              <Tag className="mr-1 h-3 w-3" /> My Markup
            </Badge>
          ) : null}
          {onEditListing || onDeleteListing ? (
            <div className="ml-auto flex gap-1">
              {onEditListing ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="h-7 w-7"
                  onClick={onEditListing}
                  aria-label={`Edit ${product.title}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              ) : null}
              {onDeleteListing ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  className="h-7 w-7"
                  onClick={onDeleteListing}
                  aria-label={`Delete ${product.title}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        <Link to={productLink} className="break-words font-semibold hover:text-primary">
          {product.title}
        </Link>
        {showOwner ? (
          <p className="break-words text-xs text-muted-foreground">
            {product.store_name ? `${product.store_name} • ` : ""}
            {product.owner_name ?? "Investours Creator"}
          </p>
        ) : null}
        {product.description ? (
          <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">
            {product.description}
          </p>
        ) : null}
        <div className="mt-auto space-y-1 pt-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {displayPrice === base ? "Publisher price" : "Buyer pays"}
            </span>
            <span className="text-lg font-bold text-primary">{formatKudiMoney(displayPrice, type)}</span>
          </div>
          {displayPrice !== base ? (
            <p className="text-[11px] text-muted-foreground">
              Publisher price {formatKudiMoney(base, type)}
              {reseller ? ` • Your price ${formatKudiMoney(salePrice, type)}` : ""}
            </p>
          ) : null}
          {ratesError ? (
            <p className="text-[11px] text-destructive">
              Current commission rates could not be verified; this estimate may be outdated.
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2 pt-2">
          {showBuy ? (
            <Button asChild size="sm" className="flex-1">
              <Link to={productLink}>Buy Now</Link>
            </Button>
          ) : null}
          {showShare ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShareOpen((open) => !open)}
              aria-expanded={shareOpen}
              className={showBuy ? "" : "flex-1"}
            >
              <Share2 className="mr-1.5 h-4 w-4" /> {shareOpen ? "Hide Share" : "Share"}
            </Button>
          ) : null}
        </div>
        {showShare && shareOpen ? (
          <div className="border-t pt-2">
            <ShareButtons url={shareUrl} text={shareText} compact />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default ProductCard;
