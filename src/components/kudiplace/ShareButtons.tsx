import { useState } from "react";
import { Check, Copy, Facebook, Linkedin, MessageCircle, Send, Share2, Twitter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

interface ShareButtonsProps {
  url: string;
  text: string;
  compact?: boolean;
}

/**
 * Social share buttons. The URL must include the sharer's referral ID
 * (?ref=CODE) so every sale from the shared link credits the sharer.
 */
export function ShareButtons({ url, text, compact = false }: ShareButtonsProps) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  const encodedUrl = encodeURIComponent(url);
  const encodedText = encodeURIComponent(text);

  const links = [
    {
      label: "WhatsApp",
      icon: MessageCircle,
      href: `https://wa.me/?text=${encodedText}%20${encodedUrl}`,
      className: "text-green-600",
    },
    {
      label: "X",
      icon: Twitter,
      href: `https://twitter.com/intent/tweet?text=${encodedText}&url=${encodedUrl}`,
      className: "text-foreground",
    },
    {
      label: "Facebook",
      icon: Facebook,
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}&quote=${encodedText}`,
      className: "text-blue-600",
    },
    {
      label: "LinkedIn",
      icon: Linkedin,
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
      className: "text-sky-700",
    },
    {
      label: "Telegram",
      icon: Send,
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`,
      className: "text-sky-500",
    },
  ];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast({ title: "Link copied", description: "Your referral link is ready to share." });
    } catch {
      toast({ title: "Could not copy", description: "Copy the link from the address bar.", variant: "destructive" });
    }
  };

  const nativeShare = async () => {
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: "KudiPlace by Investours", text, url });
        return;
      } catch {
        return;
      }
    }
    void copy();
  };

  return (
    <div className={compact ? "flex flex-wrap items-center gap-1.5" : "flex flex-wrap items-center gap-2"}>
      {links.map((link) => (
        <Button
          key={link.label}
          asChild
          variant="outline"
          size={compact ? "sm" : "icon"}
          className={compact ? "h-8 gap-1.5 px-2 text-xs" : ""}
          title={`Share on ${link.label}`}
        >
          <a href={link.href} target="_blank" rel="noopener noreferrer">
            <link.icon className={`h-4 w-4 ${link.className}`} />
            {compact ? <span>{link.label}</span> : null}
          </a>
        </Button>
      ))}
      <Button variant="outline" size={compact ? "sm" : "icon"} onClick={copy} title="Copy referral link">
        {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
        {compact ? <span>{copied ? "Copied" : "Copy"}</span> : null}
      </Button>
      <Button variant="outline" size={compact ? "sm" : "icon"} onClick={nativeShare} title="Share">
        <Share2 className="h-4 w-4" />
        {compact ? <span>Share</span> : null}
      </Button>
    </div>
  );
}

export default ShareButtons;
