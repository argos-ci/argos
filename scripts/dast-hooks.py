# ZAP hooks for scripts/dast-scan.sh:
# https://www.zaproxy.org/docs/docker/scan-hooks/
#
# Logging out revokes the session the scan signs in with, and every request
# after that sees the login page.
LOGOUT = r".*/auth/logout.*"

APP = r"https://app\.argos-ci\.com"
OAUTH_LOGIN = APP + r"/(%2e/)?auth/(github|gitlab|google)/login(\?.*)?"
FALSE_POSITIVE = "-1"

# Alerts checked and found false, by rule and URL. ZAP keeps them in its
# reports with "False Positive" as their confidence and without their
# instances, and summary.txt counts them apart. The same rule on another URL
# still counts.
FALSE_POSITIVES = [
    # Source Code Disclosure - File Inclusion: the rule compares the responses
    # to two parameter values. GraphQL answers each invalid value with its own
    # validation error, and the OAuth login redirects with a state that embeds
    # a random nonce.
    ("43", APP + r"/graphql"),
    ("43", OAUTH_LOGIN),
    # Bypassing 403: the 403 is the identity provider's, after our redirect.
    ("40038", OAUTH_LOGIN),
    # Proxy Disclosure: Caddy, which stands in for the load balancer.
    ("40025", r"https://(app|api)\.argos-ci\.com.*"),
]


def zap_started(zap, target):
    zap.spider.exclude_from_scan(LOGOUT)
    zap.ascan.exclude_from_scan(LOGOUT)
    for rule, url in FALSE_POSITIVES:
        zap.alertFilter.add_global_alert_filter(
            rule, FALSE_POSITIVE, url=url, urlisregex="true", enabled="true"
        )
