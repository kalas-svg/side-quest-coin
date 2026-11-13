"""Read-only checks for the proposed Side Quest Coin devnet exercise.

No third-party packages, wallet access, transaction signing, or token creation.
Run with --online to also check the public devnet RPC. Defaults to offline.
"""

import argparse
import json
from pathlib import Path
import urllib.error
import urllib.request


DEVNET_RPC = "https://api.devnet.solana.com"
UINT64_MAX = 2**64 - 1


def validate(config):
    token = config["practiceToken"]
    if token["network"] != "devnet" or token["rpcUrl"] != DEVNET_RPC:
        raise ValueError("This practice setup accepts only the official devnet endpoint.")
    if token["symbol"] != "SRVOTEST" or token["displayName"] != "Servo (Devnet Test)":
        raise ValueError("Keep the practice token labeled Servo (Devnet Test) with symbol SRVOTEST.")
    supply = token["proposedSupply"]
    decimals = token["decimals"]
    if not isinstance(supply, str) or not supply.isascii() or not supply.isdigit():
        raise ValueError("Proposed supply must be a whole-number string.")
    if type(decimals) is not int or not 0 <= decimals <= 9:
        raise ValueError("Choose between zero and nine decimal places for this exercise.")
    raw_supply = int(supply) * 10**decimals
    if not 0 < raw_supply <= UINT64_MAX:
        raise ValueError("Supply exceeds the token program's supported range.")
    if token["program"] != "Token-2022":
        raise ValueError("The reviewed draft uses Token-2022.")
    if set(token["extensions"]) != {"MetadataPointer", "TokenMetadata"}:
        raise ValueError("This draft permits only the basic metadata extensions.")
    if token["transferFees"] is not False or token["freezeAuthority"] is not None:
        raise ValueError("The practice draft has no transfer fees or freeze authority.")
    for key in (
        "realMoneySpendingAuthorized",
        "mainnetCreationAuthorized",
        "financialCommitmentsAuthorized",
    ):
        if config["boundaries"].get(key) is not False:
            raise ValueError("Real-money and live-network decisions need separate user approval.")
    return raw_supply


def rpc_read(method):
    if method not in {"getHealth", "getVersion"}:
        raise ValueError("Only the two read-only status calls are allowed.")
    payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method}).encode()
    request = urllib.request.Request(
        DEVNET_RPC,
        data=payload,
        headers={"Content-Type": "application/json", "User-Agent": "SideQuestCoin-Preflight/1"},
    )
    with urllib.request.urlopen(request, timeout=12) as response:
        result = json.load(response)
    if "error" in result:
        raise RuntimeError("Devnet RPC returned an error: " + str(result["error"]))
    if "result" not in result:
        raise RuntimeError("Devnet RPC returned an unexpected response.")
    return result["result"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--online", action="store_true", help="Check devnet availability (read only).")
    args = parser.parse_args()
    config_path = Path(__file__).with_name("practice-config.json")
    try:
        config = json.loads(config_path.read_text())
        raw_supply = validate(config)
        token = config["practiceToken"]
        print(f"Draft valid: devnet only; {int(token['proposedSupply']):,} {token['symbol']}; {token['decimals']} decimal places.")
        print("Smallest units:", raw_supply)
        print("No wallet has been read or created; no transaction will be sent.")
        if args.online:
            health = rpc_read("getHealth")
            if health != "ok":
                raise RuntimeError("Devnet is not reporting healthy status.")
            print("Public devnet status:", health)
            print("Public devnet software:", rpc_read("getVersion").get("solana-core", "unknown"))
        return 0
    except (KeyError, TypeError, ValueError, RuntimeError, urllib.error.URLError, TimeoutError) as error:
        print("Preflight stopped:", error)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
