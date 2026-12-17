CREATE INDEX "Render_apiKeyId_createdAt_idx" ON "Render" ("apiKeyId", "createdAt");
CREATE INDEX "GarmentMatch_userId_confirmedProductId_status_idx" ON "GarmentMatch" ("userId", "confirmedProductId", "status");
