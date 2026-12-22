import { useState } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Eye, EyeOff, Headphones, Pencil, Share2, Tag, Trash2 } from "lucide-react";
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
  franchiseSale?: boolean;
  onEditListing?: () => void;
  onDeleteListing?: () => void;
  onToggleVisibility?: () => void;
  isHidden?: boolean;
  onMarkup?: () => void;
  markupLabel?: string;
  markupDisabled?: boolean;
}

export function ProductCard({
  product,
  reseller,
  showShare = true,
  showOwner = true,
  showBuy = true,
  franchiseSale = false,
  onEditListing,
  onDeleteListing,
  onToggleVisibility,
  isHidden = false,
  onMarkup,
  markupLabel = "Markup & Add to My Store",
  markupDisabled = false,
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
  const breakdown = reseller
    ? null
    : productBreakdown(
        base,
        type,
        franchiseSale ? "franchisee" : "affiliate",
        rates,
        product.franchise_commission_rate,
      );
  const displayPrice = resellerSplit ? resellerSplit.final : (breakdown?.final ?? base);
  let shareBaseUrl = productShareUrl(product.id, profile?.referral_code);
  if (reseller) {
    const sep = shareBaseUrl.includes("?") ? "&" : "?";
    shareBaseUrl += `${sep}reseller=${encodeURIComponent(reseller.id)}`;
  }
  const isFranchiseLink = franchiseSale && Boolean(profile?.referral_code);
  const shareUrl = isFranchiseLink
    ? `${shareBaseUrl}${shareBaseUrl.includes("?") ? "&" : "?"}franchise_sale=1`
    : shareBaseUrl;
  const shareText = productShareText(product, shareUrl);
  const Icon = product.product_type === "audiobook" ? Headphones : BookOpen;
  const productParams = new URLSearchParams();
  if (reseller) productParams.set("reseller", reseller.id);
  if (isFranchiseLink && profile?.referral_code) productParams.set("ref", profile.referral_code);
  if (isFranchiseLink) productParams.set("franchise_sale", "1");
  const productQuery = productParams.toString();
  const productLink = `/kudiplace/product/${product.id}${productQuery ? `?${productQuery}` : ""}`;

  return (
    <Card className="flex h-full min-w-0 flex-col overflow-hidden transition-colors hover:border-primary/40">
      <div className="flex w-full shrink-0 justify-center bg-secondary/30 p-2">
        <div className="aspect-[210/297] w-full overflow-hidden rounded-md border border-border/60 bg-secondary/40 shadow-md">
          {product.cover_url ? (
            <img
              src={product.cover_url}
              alt={product.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-primary/20 via-primary/10 to-accent/20 px-3 text-center">
              <span className="text-2xl font-bold text-primary/70">
                {(product.title || "?").trim().charAt(0).toUpperCase()}
              </span>
              <span className="line-clamp-2 break-words text-xs font-medium text-primary/80">
                {product.title}
              </span>
            </div>
          )}
        </div>
      </div>
      <CardContent className="flex min-w-0 flex-1 flex-col gap-1 p-2">
        <div className="flex flex-wrap items-center gap-1">
          <Badge variant="secondary" className="gap-1 text-[10px]">
            <Icon className="h-3 w-3" />
            {productTypeLabel(product.product_type)}
          </Badge>
          {reseller ? (
            <Badge className="text-[10px]">
              <Tag className="mr-1 h-3 w-3" /> My Markup
            </Badge>
          ) : null}
          {isHidden ? (
            <Badge variant="destructive" className="text-[10px]">Hidden</Badge>
          ) : null}
          {onEditListing || onDeleteListing || onToggleVisibility ? (
            <div className="ml-auto flex gap-1">
              {onToggleVisibility ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="h-7 w-7"
                  onClick={onToggleVisibility}
                  aria-label={`${isHidden ? "Unhide" : "Hide"} ${product.title}`}
                  title={isHidden ? "Unhide product" : "Hide product"}
                >
                  {isHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </Button>
              ) : null}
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
        <Link to={productLink} className="line-clamp-2 break-words text-xs font-semibold hover:text-primary sm:text-sm">
          {product.title}
        </Link>
        {showOwner ? (
          <p className="line-clamp-1 break-words text-[10px] text-muted-foreground">
            {product.store_name ? `${product.store_name} • ` : ""}
            {product.owner_name ?? "Investours Creator"}
          </p>
        ) : null}
        <div className="mt-auto space-y-0.5 pt-1">
          <span className="block text-xs font-bold text-primary sm:text-sm">
            {formatKudiMoney(displayPrice, type)}
          </span>
          {ratesError ? (
            <p className="text-[11px] text-destructive">
              Current commission rates could not be verified; this estimate may be outdated.
            </p>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-1 pt-1 min-[420px]:grid-cols-2">
          {showBuy ? (
            <Button asChild size="sm" className="h-7 flex-1 px-2 text-[11px]">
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
              className="h-7 w-full px-2 text-[11px]"
            >
              <Share2 className="mr-1 h-3 w-3" /> {shareOpen ? "Hide Share" : "Share"}
            </Button>
          ) : null}
        </div>
        {onMarkup ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onMarkup}
            disabled={markupDisabled}
            className="h-7 w-full px-2 text-[11px]"
          >
            <Tag className="mr-1 h-3 w-3" /> {markupLabel}
          </Button>
        ) : null}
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
