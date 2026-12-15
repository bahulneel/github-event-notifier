import { aws } from "./aws.mjs";
import { log } from "./exec.mjs";

function headBucket(bucket, { dryRun }) {
  if (dryRun) return false;
  try {
    aws(["s3api", "head-bucket", "--bucket", bucket], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

export function bootstrapStateBucket({ dryRun }) {
  const bucket = process.env.TF_STATE_BUCKET;
  const region = process.env.AWS_REGION;
  if (dryRun) {
    log(`[dry-run] would ensure S3 state bucket: ${bucket}`);
    return;
  }
  if (headBucket(bucket, { dryRun })) {
    log(`state bucket exists: ${bucket}`);
  } else {
    log(`creating state bucket: ${bucket}`);
    if (region === "us-east-1") {
      aws(["s3api", "create-bucket", "--bucket", bucket, "--region", region], {
        dryRun,
      });
    } else {
      aws(
        [
          "s3api",
          "create-bucket",
          "--bucket",
          bucket,
          "--region",
          region,
          "--create-bucket-configuration",
          `LocationConstraint=${region}`,
        ],
        { dryRun },
      );
    }
  }
  aws(
    [
      "s3api",
      "put-bucket-versioning",
      "--bucket",
      bucket,
      "--versioning-configuration",
      "Status=Enabled",
    ],
    { dryRun },
  );
  aws(
    [
      "s3api",
      "put-bucket-encryption",
      "--bucket",
      bucket,
      "--server-side-encryption-configuration",
      '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}',
    ],
    { dryRun },
  );
  aws(
    [
      "s3api",
      "put-public-access-block",
      "--bucket",
      bucket,
      "--public-access-block-configuration",
      "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true",
    ],
    { dryRun },
  );
}

export function deleteStateBucket({ dryRun }) {
  const bucket = process.env.TF_STATE_BUCKET;
  if (dryRun) {
    log(`[dry-run] would empty and delete state bucket: ${bucket}`);
    return;
  }
  if (!headBucket(bucket, { dryRun: false })) {
    log(`state bucket not found (skip): ${bucket}`);
    return;
  }
  log(`emptying state bucket: ${bucket}`);
  aws(["s3rm", `s3://${bucket}`, "--recursive"], { dryRun });
  log(`deleting state bucket: ${bucket}`);
  aws(["s3api", "delete-bucket", "--bucket", bucket], { dryRun });
}