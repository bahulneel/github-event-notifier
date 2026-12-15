import { aws, awsAllowFail } from "./run.mjs";

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function bootstrapStateBucket(ctx) {
  const bucket = process.env.TF_STATE_BUCKET;
  const region = process.env.AWS_REGION;
  if (ctx.dryRun) {
    ctx.log(`[dry-run] would ensure state bucket: ${bucket}`);
    return;
  }

  const head = awsAllowFail(ctx, ["s3api", "head-bucket", "--bucket", bucket]);
  if (head.status !== 0) {
    ctx.log(`creating state bucket: ${bucket}`);
    if (region === "us-east-1") {
      aws(ctx, ["s3api", "create-bucket", "--bucket", bucket, "--region", region]);
    } else {
      aws(ctx, [
        "s3api",
        "create-bucket",
        "--bucket",
        bucket,
        "--region",
        region,
        "--create-bucket-configuration",
        `LocationConstraint=${region}`,
      ]);
    }
  } else {
    ctx.log(`state bucket exists: ${bucket}`);
  }

  aws(ctx, [
    "s3api",
    "put-bucket-versioning",
    "--bucket",
    bucket,
    "--versioning-configuration",
    "Status=Enabled",
  ]);
  aws(ctx, [
    "s3api",
    "put-bucket-encryption",
    "--bucket",
    bucket,
    "--server-side-encryption-configuration",
    '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}',
  ]);
  aws(ctx, [
    "s3api",
    "put-public-access-block",
    "--bucket",
    bucket,
    "--public-access-block-configuration",
    "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true",
  ]);
}

/**
 * @param {import('./context.mjs').CliContext} ctx
 */
export function purgeStateObject(ctx) {
  const bucket = process.env.TF_STATE_BUCKET;
  const key = process.env.TF_STATE_KEY;
  if (ctx.dryRun) {
    ctx.log(`[dry-run] would delete s3://${bucket}/${key}`);
    return;
  }
  aws(ctx, ["s3api", "delete-object", "--bucket", bucket, "--key", key]);
  ctx.log(`deleted state object s3://${bucket}/${key}`);
}