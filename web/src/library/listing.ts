import {
  useDefaultListing,
  type Listing,
  type ListingRequest,
} from "./useListing";
type ListingHook = (request: ListingRequest) => Listing;
const providers = Object.values(
  import.meta.glob<ListingHook>("./features/*/listing.tsx", {
    eager: true,
    import: "default",
  }),
);
if (providers.length > 1)
  throw Error("Only one listing provider can own the current view");
export const useListing: ListingHook = providers[0] ?? useDefaultListing;
