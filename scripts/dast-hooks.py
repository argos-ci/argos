# ZAP hooks for scripts/dast-scan.sh:
# https://www.zaproxy.org/docs/docker/scan-hooks/
#
# Logging out revokes the session the scan signs in with, and every request
# after that sees the login page.
LOGOUT = r".*/auth/logout.*"


def zap_started(zap, target):
    zap.spider.exclude_from_scan(LOGOUT)
    zap.ascan.exclude_from_scan(LOGOUT)
