import { Link } from "react-router-dom";
import { BookOpen, Headphones, Tag } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useCurrency } from "@/contexts/CurrencyContext";
import { useAuth } from "@/hooks/useAuth";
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
}

export function ProductCard({ product, reseller, showShare = true, showOwner = true }: ProductCardProps) {
  const { currency } = useCurrency();
  const { profile } = useAuth();
  const type = currency === "USD" ? "USD" : "NGN";
  const base = kudiPrice(product, type);
  const salePrice = reseller ? resellerPrice(reseller, type) : base;
  const resellerSplit = reseller ? resellerBreakdown(base, salePrice, type) : null;
  const breakdown = reseller ? null : productBreakdown(base, type, "affiliate");
  const displayPrice = resellerSplit ? resellerSplit.final : (breakdown?.final ?? base);
  const shareUrl = productShareUrl(product.id, profile?.referral_code);
  const shareText = productShareText(product, shareUrl);
  const Icon = product.product_type === "audiobook" ? Headphones : BookOpen;

  return (
    <Card className="flex h-full flex-col overflow-hidden transition-colors hover:border-primary/40">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-secondary/40">
        {product.cover_url ? (
          <img src={product.cover_url} alt={product.title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary/15 to-accent/15">
            <Icon className="h-12 w-12 text-primary/60" />
          </div>
        )}
        <Badge variant="secondary" className="absolute left-2 top-2 gap-1 text-[10px]">
          <Icon className="h-3 w-3" />
          {productTypeLabel(product.product_type)}
        </Badge>
        {reseller ? (
          <Badge className="absolute right-2 top-2 text-[10px]">
            <Tag className="mr-1 h-3 w-3" /> My Markup
          </Badge>
        ) : null}
      </div>
      <CardContent className="flex flex-1 flex-col gap-2 p-4">
        <Link to={`/kudiplace/product/${product.id}${reseller ? `?reseller=${reseller.id}` : ""}`} className="line-clamp-2 font-semibold hover:text-primary">
          {product.title}
        </Link>
        {showOwner ? (
          <p className="text-xs text-muted-foreground">
            {product.store_name ? `${product.store_name} · ` : ""}
            {product.owner_name ?? "Investours Creator"}
          </p>
        ) : null}
        {product.description ? (
          <p className="line-clamp-2 text-xs text-muted-foreground">{product.description}</p>
        ) : null}
        <div className="mt-auto space-y-1 pt-2">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-muted-foreground">Buyer pays</span>
            <span className="text-lg font-bold text-primary">{formatKudiMoney(displayPrice, type)}</span>
          </div>
          {reseller ? (
            <p className="text-[11px] text-muted-foreground">
              Your price {formatKudiMoney(salePrice, type)} · original {formatKudiMoney(base, type)}
            </p>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              Price {formatKudiMoney(base, type)} + 20% platform + 20% promoter
              {type === "NGN" ? " + 7.5% VAT" : ""}
            </p>
          )}
        </div>
        {showShare ? (
          <div className="pt-2">
            <ShareButtons url={shareUrl} text={shareText} compact />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default ProductCard;
