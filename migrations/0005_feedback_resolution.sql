-- 要望の自動処理（.github/workflows/feedback.yml）の結果を残す
--   status: new（未処理）| accepted（PR を作った）| hold（人の判断待ち）| rejected（見送り）| done
--   resolution: PR の URL や、保留・見送りの理由（公開してよい要約だけを書く）
ALTER TABLE feedback ADD COLUMN resolution TEXT;
ALTER TABLE feedback ADD COLUMN resolved_at TEXT;
