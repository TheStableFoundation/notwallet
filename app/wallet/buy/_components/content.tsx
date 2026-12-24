import * as React from "react";
import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import Typography from "@mui/material/Typography";
import Divider from "@mui/material/Divider";
import List from "@mui/material/List";
import CreditCardIcon from "@mui/icons-material/CreditCard";
import { openUrl } from "@tauri-apps/plugin-opener";
import { error as logError } from "@tauri-apps/plugin-log";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import ListItemIcon from "@mui/material/ListItemIcon";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { selectionFeedback } from "@tauri-apps/plugin-haptics";
import { useSearchParams } from "react-router-dom";

export default function Content() {
  const [searchParams] = useSearchParams();
  const address = searchParams.get("address");
  const [openFailed, setOpenFailed] = React.useState(false);

  // Providers are chosen on the web, so they can change without an app release.
  // The address goes after "#", which the browser never sends to the server.
  const openWebBuyPage = async () => {
    setOpenFailed(false);
    await selectionFeedback();
    try {
      await openUrl(`https://app.notwallet.eu/buy-crypto#${address ?? ""}`);
    } catch (error) {
      logError(`Could not open the buy page: ${error}`);
      setOpenFailed(true);
    }
  };

  const onRampProviders = [
    {
      id: "web",
      label: "Buy SOL",
      description: "Opens app.notwallet.eu in your browser",
      icon: <CreditCardIcon />,
      action: openWebBuyPage,
      hasChevron: true,
    },
  ];

  const renderListItem = (item: any, isLast: boolean = false) => (
    <React.Fragment key={item.id}>
      <ListItem
        sx={{
          px: 0,
          py: 2,
          cursor: "pointer",
          borderRadius: "12px",
          mx: 2,
          mb: 1,
          transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
          "&:hover": {
            bgcolor: "rgba(139, 92, 246, 0.04)",
            transform: "scale(1.01)",
          },
          "&:active": {
            transform: "scale(0.99)",
          },
        }}
        onClick={item.action}
        component="li"
        disablePadding
      >
        <ListItemIcon
          sx={{
            color: "#8B5CF6",
            minWidth: 48,
            ml: 2,
          }}
        >
          {item.icon}
        </ListItemIcon>
        <ListItemText
          primary={item.label}
          secondary={item.description}
          primaryTypographyProps={{
            sx: {
              fontSize: "16px",
              fontWeight: 500,
              color: "#1F2937",
              letterSpacing: "-0.01em",
              mb: 0.25,
            },
          }}
          secondaryTypographyProps={{
            sx: {
              fontSize: "14px",
              color: "#6B7280",
            },
          }}
        />
        {item.hasChevron && (
          <ChevronRightIcon
            sx={{
              color: "#9CA3AF",
              mr: 4,
              fontSize: "20px",
            }}
          />
        )}
      </ListItem>
      {!isLast && (
        <Divider
          sx={{
            mx: 6,
            borderColor: "rgba(139, 92, 246, 0.08)",
          }}
        />
      )}
    </React.Fragment>
  );

  return (
    <Box sx={{ width: "100%", maxWidth: 420, px: 2 }}>
      <Card
        sx={{
          width: "100%",
          borderRadius: "20px",
          boxShadow: "0 4px 20px rgba(139, 92, 246, 0.08)",
          border: "1px solid rgba(139, 92, 246, 0.06)",
          mb: 3,
          overflow: "hidden",
          bgcolor: "#FFFFFF",
        }}
      >
        <Box sx={{ p: 3, pb: 1 }}>
          <Typography
            variant="h6"
            sx={{
              fontSize: "18px",
              fontWeight: 600,
              color: "#1F2937",
              mb: 1,
              letterSpacing: "-0.02em",
            }}
          >
            Buy Crypto
          </Typography>
        </Box>
        <List sx={{ p: 0, pb: 1 }}>
          {onRampProviders.map((item, index) =>
            renderListItem(item, index === onRampProviders.length - 1),
          )}
        </List>
        {openFailed && (
          <Typography
            role="alert"
            variant="body2"
            color="error"
            sx={{ px: 3, pb: 2 }}
          >
            Could not open your browser. Go to app.notwallet.eu/buy-crypto to
            buy.
          </Typography>
        )}
      </Card>

      {/* Security Notice */}
      <Box
        sx={{
          textAlign: "center",
          mt: 4,
          px: 2,
        }}
      >
        <Typography
          variant="body2"
          sx={{
            fontSize: "14px",
            color: "#6B7280",
            lineHeight: 1.6,
            bgcolor: "rgba(139, 92, 246, 0.04)",
            border: "1px solid rgba(139, 92, 246, 0.08)",
            borderRadius: "12px",
            p: 3,
          }}
        >
          💳 You choose the provider and payment method in your browser
          <br />
          <Box
            component="span"
            sx={{
              color: "#8B5CF6",
              fontWeight: 500,
              mt: 1,
              display: "block",
            }}
          >
            Secure and trusted providers
          </Box>
        </Typography>
      </Box>
    </Box>
  );
}
