-- Remove the "Ambassador" prefix from commission labels in wallet ledgers and
-- notifications (existing rows and all future inserts), while leaving
-- ambassador program/branding text untouched.

CREATE OR REPLACE FUNCTION public.clean_commission_ambassador_text(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean TEXT;
BEGIN
  IF p_text IS NULL OR p_text !~* 'commission' THEN
    RETURN p_text;
  END IF;

  v_clean := regexp_replace(
    p_text,
    '\mAmbassador''s\s+',
    '',
    'gi'
  );
  v_clean := regexp_replace(
    v_clean,
    '\mAmbassador\s+(first[-_ ]?time|recurring|indirect|direct|level[-_ ]?[0-9]+|referral|commission|bonus|earnings?)\M',
    '\1',
    'gi'
  );
  v_clean := btrim(regexp_replace(v_clean, '\s{2,}', ' ', 'g'));

  RETURN NULLIF(v_clean, '');
END;
$$;

CREATE OR REPLACE FUNCTION public.strip_ambassador_from_wallet_narration()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.narration := public.clean_commission_ambassador_text(NEW.narration);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS strip_ambassador_from_wallet_narration_trg ON public.wallet_transactions;
CREATE TRIGGER strip_ambassador_from_wallet_narration_trg
  BEFORE INSERT OR UPDATE OF narration ON public.wallet_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.strip_ambassador_from_wallet_narration();

CREATE OR REPLACE FUNCTION public.strip_ambassador_from_notification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.title := public.clean_commission_ambassador_text(NEW.title);
  NEW.message := public.clean_commission_ambassador_text(NEW.message);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS strip_ambassador_from_notification_trg ON public.notifications;
CREATE TRIGGER strip_ambassador_from_notification_trg
  BEFORE INSERT OR UPDATE OF title, message ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.strip_ambassador_from_notification();

-- Clean historical commission rows.
UPDATE public.wallet_transactions
SET narration = public.clean_commission_ambassador_text(narration)
WHERE narration IS NOT NULL
  AND narration ~* 'ambassador'
  AND narration ~* 'commission';

UPDATE public.notifications
SET title = public.clean_commission_ambassador_text(title),
    message = public.clean_commission_ambassador_text(message)
WHERE (title ~* 'ambassador' OR message ~* 'ambassador')
  AND (title ~* 'commission' OR message ~* 'commission');
