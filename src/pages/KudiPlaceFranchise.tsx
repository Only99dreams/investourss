import { Link } from "react-router-dom";
import Header from "@/components/Header";
import { Footer } from "@/components/ui/Footer";
import { FranchisePlansSection } from "@/components/kudiplace/FranchisePlansSection";
import { Button } from "@/components/ui/button";

const KudiPlaceFranchise = () => (
  <div className="min-h-screen bg-background">
    <Header brandLabel="KudiPlace" />
    <main className="container mx-auto px-4 pb-14 pt-28">
      <div className="mb-6 text-center">
        <p className="text-sm text-muted-foreground">
          <Link to="/kudiplace" className="text-primary hover:underline">
            KudiPlace
          </Link>{" "}
          / Franchise Plans
        </p>
      </div>
      <FranchisePlansSection />
      <div className="mt-10 text-center">
        <Button asChild variant="outline">
          <Link to="/kudiplace">Back to Marketplace</Link>
        </Button>
      </div>
    </main>
    <Footer />
  </div>
);

export default KudiPlaceFranchise;
