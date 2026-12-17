// Keep the operational evidence matrix and synthetic browser coverage in sync.
export const publicRoutes=['/','/trust','/pricing','/demo','/virtual-try-on','/docs','/help','/contact','/privacy','/cookies','/refund-policy','/terms','/terms/2026-10-19','/terms/2026-10-21','/terms/2026-12-08','/terms/invalid','/status','/changelog','/auth/login','/auth/register','/auth/forgot-password','/auth/terms','/admin-access','/missing-task3-page'];
export const protectedRoutes = ['/dashboard','/onboarding','/settings','/subscription','/sdk-install','/shopify/connect'];
export const websiteRoutes = [...publicRoutes,'/tryon',...protectedRoutes,'/admin'];
