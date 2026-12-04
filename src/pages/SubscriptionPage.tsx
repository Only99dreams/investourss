import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, Crown, Check, Shield, Sparkles, Star, ArrowUpCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useAuth } from '@/hooks/useAuth';
import { isActiveSubscriber } from '@/lib/subscription';
import { SubscriptionPayment } from '@/components/SubscriptionPayment';
import Header from '@/components/Header';
import { Footer } from '@/components/ui/Footer';
import { useCurrency } from '@/contexts/CurrencyContext';
import {
  PLAN_PRICING,
  PROCESSING_FEE_NOTE,
  VAT_RATE,
  formatMoney,
  formatSavings,
} from '@/lib/pricing';
import { cn } from '@/lib/utils';

const planHierarchy: Record<string, number> = {
  monthly: 1,
  quarterly: 2,
  biennial: 3,
  annual: 4,
  b2b_quarterly: 5,
};

const SubscriptionPage = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, profile } = useAuth();
  const { currency, format } = useCurrency();
  const [selectedPlan, setSelectedPlan] = useState<'monthly' | 'quarterly' | 'biennial' | 'annual' | 'b2b_quarterly' | null>(null);

  // Purchase started from Bookmaker: return to the ebook when it finishes.
  const returnBookId = searchParams.get('book');
  const bookReturnHref = returnBookId
    ? `/bookmaker/create?book=${encodeURIComponent(returnBookId)}`
    : null;

  const currentSubType = profile?.subscription_type || null;
  const currentPlanLevel = currentSubType ? planHierarchy[currentSubType] || 0 : 0;
  const isSubscriber = isActiveSubscriber(profile);
  const isHighestPlan =
    currentSubType === 'annual' || String(currentSubType ?? '').toLowerCase().startsWith('b2b');
  const isUpgrading = isSubscriber && !isHighestPlan;

  useEffect(() => {
    if (!user) {
      navigate('/auth');
      return;
    }

    // Only redirect if user is already on the highest plan (annual or B2B).
    if (isSubscriber && isHighestPlan) {
      navigate(bookReturnHref ?? '/dashboard');
      return;
    }

    // Get plan from URL params
    const planParam = searchParams.get('plan');
    if (planParam) {
      if (planParam.includes('monthly')) {
        setSelectedPlan('monthly');
      } else if (planParam.includes('quarterly')) {
        setSelectedPlan('quarterly');
      } else if (planParam.includes('biennial') || planParam.includes('bi-annual')) {
        setSelectedPlan('biennial');
      } else if (planParam.includes('annual')) {
        setSelectedPlan('annual');
      } else if (planParam.includes('b2b')) {
        setSelectedPlan('b2b_quarterly');
      }
    }
  }, [user, profile, searchParams, navigate, isSubscriber, isHighestPlan, currentSubType, bookReturnHref]);

  const handlePaymentSuccess = () => {
    navigate(bookReturnHref ?? '/dashboard');
  };

  const handleCancel = () => {
    navigate(bookReturnHref ?? '/pricing');
  };

  // Only block if already on the highest tier or not logged in.
  if (!user || (isSubscriber && isHighestPlan)) {
    return null;
  }

  if (selectedPlan) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 sm:px-6 pt-24 md:pt-28 pb-6 sm:pb-8 max-w-4xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-6"
          >
            <Button
              variant="ghost"
              onClick={() => setSelectedPlan(null)}
              className="mb-4"
            >
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to Plan Selection
            </Button>
          </motion.div>

          <SubscriptionPayment
            planType={selectedPlan}
            onSuccess={handlePaymentSuccess}
            onCancel={handleCancel}
          />
        </main>
        <Footer />
      </div>
    );
  }

  const plans = [
    {
      key: 'monthly' as const,
      name: '1-Month Plan',
      description: 'Perfect for getting started',
      price: 38250,
      period: 'month',
      savings: null,
      icon: Crown,
      featured: false,
      features: [
        '4 ebooks per month on Bookmaker',
        'Unlimited AI Business Plan Generator usage',
        'Unlimited AI Financial Tutor access',
        'Unlimited Scam Detector access',
        'Premium educational content',
        'Mentorship resources and support',
        'Save and access your business plans',
        'Priority support',
        'Cancel anytime',
      ],
    },
    {
      key: 'quarterly' as const,
      name: '3-Month Plan',
      description: 'Great for building momentum',
      price: 102000,
      period: '3 months',
      savings: 'Save ₦12,750',
      icon: Star,
      featured: false,
      features: [
        'All 1-Month Plan features',
        '8 ebooks per quarter on Bookmaker',
        '11% savings compared to monthly payments',
        'Extended support period',
        'Priority feature access',
        'Better value for consistent learners and entrepreneurs',
      ],
    },
    {
      key: 'biennial' as const,
      name: '6-Month Plan',
      description: 'Best value for committed learners and entrepreneurs',
      price: 191250,
      period: '6 months',
      savings: 'Save ₦38,250',
      icon: Star,
      featured: true,
      features: [
        'All 1-Month Plan features',
        '16 ebooks every 6 months on Bookmaker',
        '17% savings compared to monthly payments',
        'Extended support period',
        'Priority feature access',
        'More time to build skills, launch projects, and achieve results',
      ],
    },
    {
      key: 'annual' as const,
      name: '12-Month Plan',
      description: 'Maximum value for serious builders',
      price: 382500,
      period: '12 months',
      savings: 'Save ₦76,500',
      icon: Shield,
      featured: false,
      features: [
        'All 6-Month Plan features',
        '32 ebooks per year on Bookmaker',
        'VIP support',
        'Early access to new AI tools and features',
        'Priority participation in selected Investours programs',
        'Certificate of Completion for eligible programs',
      ],
    },
    {
      key: 'b2b_quarterly' as const,
      name: 'B2B Plan',
      description: 'For big promoters, organizations, institutions, and teams',
      price: 1440000,
      period: '12 months',
      savings: null,
      icon: Shield,
      featured: false,
      features: [
        'All 12-Month Plan features',
        'Unlimited ebooks for your team on Bookmaker',
        'Dedicated account manager',
        'Custom learning pathways',
        'Organizational analytics dashboard',
        'Priority support',
        'Suitable for NGOs, Cooperatives, Schools, and Corporate Teams',
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 sm:px-6 pt-24 md:pt-28 pb-8 sm:pb-12 md:pb-16 max-w-5xl">
        {/* Upgrade Banner for existing subscribers */}
        {isUpgrading && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-6"
          >
            <Alert className="border-primary/30 bg-primary/5">
              <ArrowUpCircle className="h-5 w-5 text-primary" />
              <AlertDescription className="text-sm sm:text-base">
                You're currently on the <strong className="capitalize">{currentSubType}</strong> plan.
                Upgrade to a higher plan to unlock more savings and benefits!
              </AlertDescription>
            </Alert>
          </motion.div>
        )}

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-8 sm:mb-12"
        >
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold mb-3 sm:mb-4">
            {isUpgrading ? 'Upgrade Your Plan' : 'Choose Your Subscription Plan'}
          </h1>
          <p className="text-base sm:text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto">
            {isUpgrading
              ? 'Switch to a longer plan for bigger savings and better benefits'
              : 'Unlock unlimited access to AI tools, premium content, and priority support'
            }
          </p>
        </motion.div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {plans.map((plan, index) => {
            const Icon = plan.icon;
            const planPricing = PLAN_PRICING[plan.key];
            const basePrice = currency === 'USD' ? planPricing.usd : planPricing.ngn;
            const vatAmount = currency === 'NGN' ? Math.round(basePrice * VAT_RATE) : 0;
            const totalWithVat = basePrice + vatAmount;
            const savings = formatSavings(planPricing, currency);
            const planLevel = planHierarchy[plan.key];
            const isCurrentPlan = isSubscriber && currentSubType === plan.key;
            const isLowerPlan = isSubscriber && planLevel <= currentPlanLevel;
            const isUpgradeable = !isCurrentPlan && !isLowerPlan;

            return (
              <motion.div
                key={plan.key}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 * (index + 1) }}
                className={cn(
                  plan.featured && 'sm:col-span-2 lg:col-span-1',
                  'flex'
                )}
              >
                <Card className={cn(
                  'flex flex-col w-full transition-all duration-200',
                  isCurrentPlan
                    ? 'border-2 border-green-500 bg-green-50/30 shadow-md'
                    : isLowerPlan
                    ? 'border opacity-60'
                    : plan.featured
                    ? 'border-2 border-primary shadow-lg relative hover:shadow-xl'
                    : 'border hover:border-primary/50 hover:shadow-lg'
                )}>
                  {/* Badges */}
                  {isCurrentPlan && (
                    <div className="absolute -top-3 left-1/2 transform -translate-x-1/2 z-10">
                      <Badge className="bg-green-600 text-white px-3 py-1 text-xs font-semibold shadow-md">
                        CURRENT PLAN
                      </Badge>
                    </div>
                  )}
                  {!isCurrentPlan && plan.featured && !isLowerPlan && (
                    <div className="absolute -top-3 left-1/2 transform -translate-x-1/2 z-10">
                      <Badge className="bg-primary text-primary-foreground px-3 py-1 text-xs font-semibold shadow-md">
                        RECOMMENDED
                      </Badge>
                    </div>
                  )}
                  {!isCurrentPlan && isUpgrading && isUpgradeable && !plan.featured && (
                    <div className="absolute -top-3 left-1/2 transform -translate-x-1/2 z-10">
                      <Badge className="bg-blue-600 text-white px-3 py-1 text-xs font-semibold shadow-md">
                        UPGRADE
                      </Badge>
                    </div>
                  )}

                  <CardHeader className={cn('text-center', (plan.featured || isCurrentPlan || (isUpgrading && isUpgradeable)) && 'pt-8')}>
                    <CardTitle className="flex items-center justify-center gap-2 text-lg sm:text-xl">
                      <Icon className="h-5 w-5 text-primary shrink-0" />
                      {plan.name}
                    </CardTitle>
                    <CardDescription className="text-sm">{plan.description}</CardDescription>
                    <div className="mt-4 space-y-1">
                      <div>
                        <span className="text-3xl sm:text-4xl font-bold">{format(basePrice)}</span>
                        <span className="text-muted-foreground text-sm"> / {plan.period}</span>
                      </div>
                      {currency === 'NGN' && (
                        <div className="text-xs text-muted-foreground">
                          + {formatMoney(vatAmount, 'NGN')} VAT (7.5%) ={' '}
                          <span className="font-semibold text-foreground">{formatMoney(totalWithVat, 'NGN')}</span>{' '}
                          at checkout
                        </div>
                      )}
                      <div className="text-xs text-muted-foreground">{PROCESSING_FEE_NOTE}</div>
                      {savings && (
                        <div className="text-sm text-green-600 font-semibold">{savings}</div>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-col flex-1 space-y-4">
                    <ul className="space-y-2.5 text-sm flex-1">
                      {plan.features.map((feature, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Check className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>

                    {isCurrentPlan ? (
                      <Button
                        className="w-full mt-auto bg-green-600 hover:bg-green-600 cursor-default"
                        size="lg"
                        disabled
                      >
                        <Check className="h-4 w-4 mr-2" />
                        Your Current Plan
                      </Button>
                    ) : isLowerPlan ? (
                      <Button
                        className="w-full mt-auto"
                        size="lg"
                        variant="outline"
                        disabled
                      >
                        Lower Plan
                      </Button>
                    ) : (
                      <Button
                        className={cn(
                          'w-full mt-auto',
                          isUpgrading
                            ? 'bg-blue-600 hover:bg-blue-700'
                            : plan.featured
                            ? 'bg-primary hover:bg-primary/90'
                            : ''
                        )}
                        size="lg"
                        onClick={() => setSelectedPlan(plan.key)}
                      >
                        {isUpgrading ? (
                          <>
                            <ArrowUpCircle className="h-4 w-4 mr-2" />
                            Upgrade to {plan.name}
                          </>
                        ) : (
                          <>Select {plan.name}</>
                        )}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
        </div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
          className="text-center mt-8 sm:mt-12"
        >
          <p className="text-xs text-muted-foreground mb-2">
            Plan allowances cover ebook creation only. Audiobook narration is paid with platform credits from a credit pack.
          </p>
          <p className="text-xs text-muted-foreground mb-4">
            {currency === 'NGN'
              ? 'NGN prices are exclusive of 7.5% VAT, which is calculated at checkout. '
              : ''}
            {PROCESSING_FEE_NOTE}
          </p>
          <Button variant="outline" onClick={() => navigate('/pricing')}>
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Pricing
          </Button>
        </motion.div>
      </main>
      <Footer />
    </div>
  );
};

export default SubscriptionPage;