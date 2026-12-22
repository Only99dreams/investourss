ALTER TABLE public.wallets
  ADD COLUMN IF NOT EXISTS franchise_ad_allowance_ngn_balance NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS franchise_ad_allowance_usd_balance NUMERIC(15,2) NOT NULL DEFAULT 0;

INSERT INTO public.system_settings (key, value, updated_at)
VALUES ('pricing_section_order', '"premium_first"'::jsonb, now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.kudiplace_credit_wallet(
  p_user_id UUID,
  p_amount NUMERIC,
  p_currency TEXT,
  p_narration TEXT,
  p_source TEXT,
  p_actor_id UUID DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wallet_id UUID;
  v_currency TEXT := CASE WHEN upper(COALESCE(p_currency, 'NGN')) = 'USD' THEN 'USD' ELSE 'NGN' END;
BEGIN
  IF p_user_id IS NULL OR COALESCE(p_amount, 0) <= 0 THEN RETURN; END IF;

  SELECT id INTO v_wallet_id FROM public.wallets WHERE user_id = p_user_id;
  IF v_wallet_id IS NULL THEN
    INSERT INTO public.wallets (user_id) VALUES (p_user_id) RETURNING id INTO v_wallet_id;
  END IF;

  IF p_source = 'franchise_ad_allowance' AND v_currency = 'USD' THEN
    UPDATE public.wallets
    SET franchise_ad_allowance_usd_balance = COALESCE(franchise_ad_allowance_usd_balance, 0) + p_amount,
        updated_at = now()
    WHERE id = v_wallet_id;
  ELSIF p_source = 'franchise_ad_allowance' THEN
    UPDATE public.wallets
    SET franchise_ad_allowance_ngn_balance = COALESCE(franchise_ad_allowance_ngn_balance, 0) + p_amount,
        updated_at = now()
    WHERE id = v_wallet_id;
  ELSIF v_currency = 'USD' THEN
    UPDATE public.wallets
    SET gfe_wallet_balance = COALESCE(gfe_wallet_balance, 0) + p_amount,
        updated_at = now()
    WHERE id = v_wallet_id;
  ELSE
    UPDATE public.wallets
    SET user_wallet_balance = COALESCE(user_wallet_balance, 0) + p_amount,
        updated_at = now()
    WHERE id = v_wallet_id;
  END IF;

  INSERT INTO public.wallet_transactions (
    wallet_id, transaction_type, amount, narration, source, status, actor_id, currency
  ) VALUES (
    v_wallet_id, 'credit', ROUND(p_amount, 2), p_narration, p_source, 'completed', p_actor_id, v_currency
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.request_withdrawal(
  p_amount NUMERIC,
  p_wallet_type TEXT DEFAULT 'user_wallet',
  p_currency TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile RECORD;
  v_wallet RECORD;
  v_currency TEXT;
  v_symbol TEXT;
  v_minimum NUMERIC;
  v_fee_rate NUMERIC;
  v_fee NUMERIC;
  v_net NUMERIC;
  v_balance NUMERIC;
  v_txn_id UUID;
  v_req_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Not authenticated.');
  END IF;
  IF p_wallet_type NOT IN (
    'user_wallet', 'gfe_wallet',
    'franchise_ad_allowance_ngn', 'franchise_ad_allowance_usd'
  ) THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Invalid wallet type.');
  END IF;

  v_currency := CASE
    WHEN p_wallet_type IN ('gfe_wallet', 'franchise_ad_allowance_usd') THEN 'USD'
    ELSE 'NGN'
  END;
  v_symbol := CASE WHEN v_currency = 'USD' THEN '$' ELSE '₦' END;
  v_minimum := CASE WHEN v_currency = 'USD' THEN 20 ELSE 5000 END;
  IF p_amount IS NULL OR p_amount < v_minimum THEN
    RETURN jsonb_build_object(
      'success', FALSE,
      'message', 'Minimum withdrawal is ' || v_symbol || v_minimum::TEXT || '.'
    );
  END IF;

  SELECT id, user_tier, has_active_subscription INTO v_profile
  FROM public.profiles WHERE id = v_user_id;
  IF COALESCE(v_profile.has_active_subscription, FALSE)
     OR v_profile.user_tier IN ('premium', 'exclusive') THEN
    v_fee_rate := public.read_commission_setting('premium_withdrawal_fee', 0.10);
  ELSE
    v_fee_rate := public.read_commission_setting('general_withdrawal_fee', 0.15);
  END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Wallet not found.');
  END IF;
  IF COALESCE(v_wallet.bank_account_number, '') = '' THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Add your bank details before requesting a withdrawal.');
  END IF;

  v_balance := CASE p_wallet_type
    WHEN 'gfe_wallet' THEN COALESCE(v_wallet.gfe_wallet_balance, 0)
    WHEN 'franchise_ad_allowance_ngn' THEN COALESCE(v_wallet.franchise_ad_allowance_ngn_balance, 0)
    WHEN 'franchise_ad_allowance_usd' THEN COALESCE(v_wallet.franchise_ad_allowance_usd_balance, 0)
    ELSE COALESCE(v_wallet.user_wallet_balance, 0)
  END;
  IF v_balance < p_amount THEN
    RETURN jsonb_build_object('success', FALSE, 'message', 'Insufficient funds in selected wallet.');
  END IF;

  v_fee := ROUND(p_amount * v_fee_rate, 2);
  v_net := p_amount - v_fee;

  IF p_wallet_type = 'gfe_wallet' THEN
    UPDATE public.wallets SET gfe_wallet_balance = gfe_wallet_balance - p_amount, updated_at = now()
    WHERE id = v_wallet.id;
  ELSIF p_wallet_type = 'franchise_ad_allowance_ngn' THEN
    UPDATE public.wallets SET franchise_ad_allowance_ngn_balance = franchise_ad_allowance_ngn_balance - p_amount, updated_at = now()
    WHERE id = v_wallet.id;
  ELSIF p_wallet_type = 'franchise_ad_allowance_usd' THEN
    UPDATE public.wallets SET franchise_ad_allowance_usd_balance = franchise_ad_allowance_usd_balance - p_amount, updated_at = now()
    WHERE id = v_wallet.id;
  ELSE
    UPDATE public.wallets SET user_wallet_balance = user_wallet_balance - p_amount, updated_at = now()
    WHERE id = v_wallet.id;
  END IF;

  INSERT INTO public.wallet_transactions (
    wallet_id, amount, transaction_type, narration, source, status, currency
  ) VALUES (
    v_wallet.id, p_amount, 'debit', 'Withdrawal request (pending approval)', 'withdrawal', 'pending', v_currency
  ) RETURNING id INTO v_txn_id;

  INSERT INTO public.withdrawal_requests (
    user_id, amount, gross_amount, fee_amount, fee_rate, wallet_type,
    status, wallet_transaction_id, currency
  ) VALUES (
    v_user_id, v_net, p_amount, v_fee, v_fee_rate, p_wallet_type, 'pending', v_txn_id, v_currency
  ) RETURNING id INTO v_req_id;

  RETURN jsonb_build_object(
    'success', TRUE, 'request_id', v_req_id, 'gross_amount', p_amount,
    'fee_rate', v_fee_rate, 'fee_amount', v_fee, 'net_amount', v_net, 'currency', v_currency
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.process_withdrawal_request(
  p_request_id UUID,
  p_admin_id UUID,
  p_action TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req RECORD;
  v_admin_name TEXT;
  v_symbol TEXT;
BEGIN
  IF NOT public.has_role(p_admin_id, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admin privileges required';
  END IF;

  SELECT * INTO v_req
  FROM public.withdrawal_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal request not found'; END IF;
  IF v_req.status <> 'pending' THEN RAISE EXCEPTION 'Withdrawal request already processed'; END IF;

  v_symbol := CASE WHEN upper(COALESCE(v_req.currency, 'NGN')) = 'USD' THEN '$' ELSE '₦' END;
  SELECT full_name INTO v_admin_name FROM public.profiles WHERE id = p_admin_id;

  IF p_action = 'approve' THEN
    UPDATE public.withdrawal_requests
    SET status = 'approved', processed_by = p_admin_id, processed_at = now(),
        notes = CONCAT('Approved by ', COALESCE(v_admin_name, 'Admin'))
    WHERE id = p_request_id;

    IF v_req.wallet_transaction_id IS NOT NULL THEN
      UPDATE public.wallet_transactions SET status = 'completed' WHERE id = v_req.wallet_transaction_id;
    END IF;

    INSERT INTO public.notifications (user_id, title, message, type)
    VALUES (
      v_req.user_id, '✅ Withdrawal Approved',
      'Your withdrawal of ' || v_symbol || v_req.amount::TEXT || ' has been approved and is being processed to your bank account.',
      'withdrawal_approved'
    );
  ELSIF p_action = 'reject' THEN
    UPDATE public.withdrawal_requests
    SET status = 'rejected', processed_by = p_admin_id, processed_at = now(),
        notes = CONCAT('Rejected by ', COALESCE(v_admin_name, 'Admin'))
    WHERE id = p_request_id;

    IF v_req.wallet_type = 'gfe_wallet' THEN
      UPDATE public.wallets SET gfe_wallet_balance = COALESCE(gfe_wallet_balance, 0) + v_req.gross_amount, updated_at = now()
      WHERE user_id = v_req.user_id;
    ELSIF v_req.wallet_type = 'franchise_ad_allowance_ngn' THEN
      UPDATE public.wallets SET franchise_ad_allowance_ngn_balance = franchise_ad_allowance_ngn_balance + v_req.gross_amount, updated_at = now()
      WHERE user_id = v_req.user_id;
    ELSIF v_req.wallet_type = 'franchise_ad_allowance_usd' THEN
      UPDATE public.wallets SET franchise_ad_allowance_usd_balance = franchise_ad_allowance_usd_balance + v_req.gross_amount, updated_at = now()
      WHERE user_id = v_req.user_id;
    ELSE
      UPDATE public.wallets SET user_wallet_balance = COALESCE(user_wallet_balance, 0) + v_req.gross_amount, updated_at = now()
      WHERE user_id = v_req.user_id;
    END IF;

    IF v_req.wallet_transaction_id IS NOT NULL THEN
      UPDATE public.wallet_transactions SET status = 'cancelled' WHERE id = v_req.wallet_transaction_id;
    END IF;

    INSERT INTO public.wallet_transactions (wallet_id, amount, transaction_type, narration, source, status, currency)
    SELECT w.id, v_req.gross_amount, 'credit', 'Withdrawal rejected - funds returned',
           'withdrawal_refund', 'completed', v_req.currency
    FROM public.wallets w
    WHERE w.user_id = v_req.user_id;

    INSERT INTO public.notifications (user_id, title, message, type)
    VALUES (
      v_req.user_id, 'Withdrawal Rejected',
      'Your withdrawal request of ' || v_symbol || v_req.gross_amount::TEXT || ' was rejected. The amount has been returned to your wallet.',
      'withdrawal_rejected'
    );
  ELSE
    RAISE EXCEPTION 'Invalid action: %', p_action;
  END IF;

  RETURN TRUE;
END;
$$;

NOTIFY pgrst, 'reload schema';
