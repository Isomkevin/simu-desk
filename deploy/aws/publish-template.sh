#!/usr/bin/env bash
# Upload the CloudFormation template to S3 and print a "Launch Stack" link (AWS only accepts template URLs on S3).
#
#   bash deploy/aws/publish-template.sh <bucket> [region]
#
# The bucket must allow public reads of this one object (or keep it private and only use the link while signed in
# to the same account). Put the printed link behind the button in the README:
#   [![Launch Stack](https://s3.amazonaws.com/cloudformation-examples/cloudformation-launch-stack.png)](<link>)
set -euo pipefail
BUCKET="${1:?usage: publish-template.sh <bucket> [region]}"
REGION="${2:-${AWS_REGION:-eu-west-1}}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KEY="simu-desk/simu-desk.yaml"

aws cloudformation validate-template --region "$REGION" --template-body "file://$HERE/simu-desk.yaml" >/dev/null
aws s3 cp "$HERE/simu-desk.yaml" "s3://$BUCKET/$KEY" --region "$REGION" --content-type text/yaml
URL="https://$BUCKET.s3.$REGION.amazonaws.com/$KEY"
echo "Template: $URL"
echo "Launch Stack link:"
echo "https://console.aws.amazon.com/cloudformation/home?region=$REGION#/stacks/create/review?templateURL=$URL&stackName=simu-desk"
