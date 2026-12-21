import { useState, useEffect } from "react";
import { Routes, Route, useNavigate, useSearchParams, Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { ProfileSection } from "@/components/dashboard/sections/ProfileSection";
import { WalletsSection } from "@/components/dashboard/sections/WalletsSection";
import { EducationSection } from "@/components/dashboard/sections/EducationSection";
import { InvestmentsSection } from "@/components/dashboard/sections/InvestmentsSection";
import { ReferralsSection } from "@/components/dashboard/sections/ReferralsSection";
import { MessagesSection } from "@/components/dashboard/sections/MessagesSection";
import { AIReportsSection } from "@/components/dashboard/sections/AIReportsSection";
import { CertificatesSection } from "@/components/dashboard/sections/CertificatesSection";
import { RequestCertificateSection } from "@/components/dashboard/sections/RequestCertificateSection";
import { SettingsSection } from "@/components/dashboard/sections/SettingsSection";
import { NotificationsSection } from "@/components/dashboard/sections/NotificationsSection";
import { LeaderboardSection } from "@/components/dashboard/sections/LeaderboardSection";
import { SavedPlansSection } from "@/components/dashboard/sections/SavedPlansSection";
import { BookmakerHistorySection } from "@/components/dashboard/sections/BookmakerHistorySection";
import { MyStoreSection } from "@/components/dashboard/sections/MyStoreSection";
import { MarketplaceSection } from "@/components/dashboard/sections/MarketplaceSection";
import { StoreAnalyticsSection } from "@/components/dashboard/sections/StoreAnalyticsSection";
import { AuditorDashboard } from "@/pages/AuditorDashboard";
import { CreditReadinessPage } from "@/pages/CreditReadinessPage";
import AuditHistoryPage from "@/pages/AuditHistoryPage";
import { FHAPortfolioSection } from "@/components/dashboard/sections/FHAPortfolioSection";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { captureReferralCode } from "@/lib/referral";
import { Loader2 } from "lucide-react";

const Dashboard = () => {
  const { user, profile, isLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) {
      // Keep any ?ref= code so the visitor is still credited after they sign up.
      captureReferralCode(searchParams.get("ref"));
      navigate("/auth");
    }
  }, [user, isLoading, navigate, searchParams]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="min-h-screen bg-background flex">
      {/* Desktop Sidebar */}
      <div className="hidden md:block">
        <DashboardSidebar />
      </div>

      {/* Mobile Sidebar */}
      <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
        <SheetContent side="left" className="p-0 w-64">
          <DashboardSidebar />
        </SheetContent>
      </Sheet>

      {/* Main Content */}
      <div className="flex-1 flex flex-col">
        <Routes>
          <Route index element={<Navigate to="/dashboard/education" replace />} />
          <Route path="/profile" element={
            <>
              <DashboardHeader title="Profile" onMenuClick={() => setSidebarOpen(true)} />
              <ProfileSection />
            </>
          } />
          <Route path="/wallets" element={
            <>
              <DashboardHeader title="Wallets" onMenuClick={() => setSidebarOpen(true)} />
              <WalletsSection />
            </>
          } />
          <Route path="/education" element={
            <>
              <DashboardHeader title="Education & Mentorship" onMenuClick={() => setSidebarOpen(true)} />
              <EducationSection />
            </>
          } />
          <Route path="/request-certificate" element={
            <>
              <DashboardHeader title="Request Certificate" onMenuClick={() => setSidebarOpen(true)} />
              <RequestCertificateSection />
            </>
          } />
          <Route path="/investments" element={
            <>
              <DashboardHeader title="My Investments" onMenuClick={() => setSidebarOpen(true)} />
              <InvestmentsSection />
            </>
          } />
          <Route path="/certificates" element={
            <>
              <DashboardHeader title="My Certificates" onMenuClick={() => setSidebarOpen(true)} />
              <CertificatesSection />
            </>
          } />
          <Route path="/followers" element={
            <>
              <DashboardHeader title="Followers & Performance" onMenuClick={() => setSidebarOpen(true)} />
              <ReferralsSection />
            </>
          } />
          <Route path="/messages" element={
            <>
              <DashboardHeader title="Messages" onMenuClick={() => setSidebarOpen(true)} />
              <MessagesSection />
            </>
          } />
          <Route path="/settings" element={
            <>
              <DashboardHeader title="Settings" onMenuClick={() => setSidebarOpen(true)} />
              <SettingsSection />
            </>
          } />
          <Route path="/notifications" element={
            <>
              <DashboardHeader title="Notifications" onMenuClick={() => setSidebarOpen(true)} />
              <NotificationsSection />
            </>
          } />
          <Route path="/plans" element={
            <>
              <DashboardHeader title="My Business Plans" onMenuClick={() => setSidebarOpen(true)} />
              <SavedPlansSection />
            </>
          } />
          <Route path="/bookmaker" element={
            <>
              <DashboardHeader title="Bookmaker" onMenuClick={() => setSidebarOpen(true)} />
              <BookmakerHistorySection />
            </>
          } />
          <Route path="/my-store" element={
            <>
              <DashboardHeader title="My Store" onMenuClick={() => setSidebarOpen(true)} />
              <MyStoreSection />
            </>
          } />
          <Route path="/marketplace" element={
            <>
              <DashboardHeader title="Marketplace" onMenuClick={() => setSidebarOpen(true)} />
              <MarketplaceSection />
            </>
          } />
          <Route path="/store-analytics" element={
            <>
              <DashboardHeader title="Store Analytics" onMenuClick={() => setSidebarOpen(true)} />
              <StoreAnalyticsSection />
            </>
          } />
          <Route path="/ai-reports" element={
            <>
              <DashboardHeader title="AI Reports" onMenuClick={() => setSidebarOpen(true)} />
              <AIReportsSection />
            </>
          } />
          <Route path="/auditor" element={
            <>
              <DashboardHeader title="AI Financial Auditor" onMenuClick={() => setSidebarOpen(true)} />
              <AuditorDashboard embedded />
            </>
          } />
          <Route path="/credit-readiness" element={
            <>
              <DashboardHeader title="Credit Readiness Assessment" onMenuClick={() => setSidebarOpen(true)} />
              <CreditReadinessPage />
            </>
          } />
          <Route path="/audit-history" element={
            <>
              <DashboardHeader title="Audit History" onMenuClick={() => setSidebarOpen(true)} />
              <AuditHistoryPage />
            </>
          } />
          {/* Legacy path kept so older links/bookmarks still land in the right place */}
          <Route path="/health-guidance" element={<Navigate to="/dashboard/audit-history" replace />} />
          <Route path="/fha-portfolio" element={
            <>
              <DashboardHeader title="Portfolio" onMenuClick={() => setSidebarOpen(true)} />
              <FHAPortfolioSection />
            </>
          } />
          <Route path="/microinsurance" element={
            <>
              <DashboardHeader title="Microinsurance" onMenuClick={() => setSidebarOpen(true)} />
              <div className="p-6">
                <p className="text-muted-foreground">Microinsurance. Coming soon...</p>
              </div>
            </>
          } />
          <Route path="/leaderboard" element={
            <>
              <DashboardHeader title="AI Challenge Leaderboard" onMenuClick={() => setSidebarOpen(true)} />
              <LeaderboardSection />
            </>
          } />
          <Route path="/sdg" element={
            <>
              <DashboardHeader title="SDG Impact" onMenuClick={() => setSidebarOpen(true)} />
              <div className="p-6">
                <p className="text-muted-foreground">SDG Impact. Coming soon...</p>
              </div>
            </>
          } />
          <Route path="/complaints" element={
            <>
              <DashboardHeader title="Complaints" onMenuClick={() => setSidebarOpen(true)} />
              <div className="p-6">
                <p className="text-muted-foreground">Complaints. Coming soon...</p>
              </div>
            </>
          } />
          <Route path="/*" element={
            <>
              <DashboardHeader title="Dashboard" onMenuClick={() => setSidebarOpen(true)} />
              <div className="p-6">
                <p className="text-muted-foreground">Coming soon...</p>
              </div>
            </>
          } />
        </Routes>
      </div>
    </div>
  );
};

export default Dashboard;
