import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as iam from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import { z } from "zod";

export const ArgosDatabaseTunnelStackPropsSchema = z.object({
  stage: z.enum(["development", "production"]),
  vpcId: z.string(),
  /** A public subnet: the instance reaches Session Manager over the internet. */
  subnetId: z.string(),
  /** The zone of `subnetId`. The database's own, or AWS bills the traffic. */
  availabilityZone: z.string(),
  databaseSecurityGroupId: z.string(),
});

type ArgosDatabaseTunnelStackOwnProps = z.infer<
  typeof ArgosDatabaseTunnelStackPropsSchema
>;

interface ArgosDatabaseTunnelStackProps
  extends cdk.StackProps, ArgosDatabaseTunnelStackOwnProps {}

/**
 * The instance engineers reach the database through, with Session Manager
 * (`scripts/db-tunnel.sh`). It accepts no inbound connection, and only
 * forwards: logging in to Postgres still takes the engineer's own IAM token.
 */
export class ArgosDatabaseTunnelStack extends cdk.Stack {
  constructor(
    scope: Construct,
    id: string,
    props: ArgosDatabaseTunnelStackProps,
  ) {
    super(scope, id, props);

    const { stage, vpcId, subnetId, availabilityZone } = props;

    const vpc = ec2.Vpc.fromVpcAttributes(this, "Vpc", {
      vpcId,
      availabilityZones: [availabilityZone],
      publicSubnetIds: [subnetId],
    });

    const securityGroup = new ec2.SecurityGroup(this, "SecurityGroup", {
      vpc,
      description: "Database tunnel. No inbound.",
      allowAllOutbound: false,
    });
    securityGroup.addEgressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(443),
      "Session Manager",
    );
    securityGroup.connections.allowTo(
      ec2.SecurityGroup.fromSecurityGroupId(
        this,
        "DatabaseSecurityGroup",
        props.databaseSecurityGroupId,
      ),
      ec2.Port.tcp(5432),
      "Database tunnel",
    );

    // Not the managed AmazonSSMManagedInstanceCore: it also grants
    // `ssm:GetParameter` on every parameter, the production secrets included.
    const role = new iam.Role(this, "Role", {
      assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
    });
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          "ssm:UpdateInstanceInformation",
          "ssmmessages:CreateControlChannel",
          "ssmmessages:CreateDataChannel",
          "ssmmessages:OpenControlChannel",
          "ssmmessages:OpenDataChannel",
        ],
        resources: ["*"],
      }),
    );

    const instance = new ec2.Instance(this, "Instance", {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      associatePublicIpAddress: true,
      securityGroup,
      role,
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.T4G,
        ec2.InstanceSize.NANO,
      ),
      creditSpecification: ec2.CpuCredits.STANDARD,
      // Resolved on every deploy, so a newer image replaces the instance. That
      // is how it gets its security updates.
      machineImage: ec2.MachineImage.latestAmazonLinux2023({
        cpuType: ec2.AmazonLinuxCpuType.ARM_64,
      }),
      httpTokens: ec2.HttpTokens.REQUIRED,
      httpPutResponseHopLimit: 1,
      blockDevices: [
        {
          deviceName: "/dev/xvda",
          volume: ec2.BlockDeviceVolume.ebs(8, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
          }),
        },
      ],
    });
    // `scripts/db-tunnel.sh` finds the instance by this name.
    cdk.Tags.of(instance).add("Name", `argos-database-tunnel-${stage}`);

    new cdk.CfnOutput(this, "InstanceId", { value: instance.instanceId });
  }
}
